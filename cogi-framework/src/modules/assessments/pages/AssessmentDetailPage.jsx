import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CDropdown,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CNav,
  CNavItem,
  CNavLink,
  CRow,
  CSpinner,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import { getLearningManagementBootstrap, getQuestionById, getQuestionStimuli, getQuestionUsageProtection, updateQuestion } from '../../learning-management/services/learningObjectApi'
import QuestionEditorModal from '../../learning-management/components/QuestionEditorModal'
import AssessmentEditorModal from '../components/AssessmentEditorModal'
import AssessmentPreview from '../components/AssessmentPreview'
import AssessmentPlacementRulesTab from '../components/AssessmentPlacementRulesTab'
import AssessmentSpeakingCriteriaTab from '../components/AssessmentSpeakingCriteriaTab'
import AssessmentQuestionEditorModal from '../components/AssessmentQuestionEditorModal'
import AssessmentQuestionPickerModal from '../components/AssessmentQuestionPickerModal'
import AssessmentRandomQuestionModal from '../components/AssessmentRandomQuestionModal'
import AssessmentSectionEditorModal from '../components/AssessmentSectionEditorModal'
import AssessmentValidationSummary from '../components/AssessmentValidationSummary'
import AssessmentVersionEditorModal from '../components/AssessmentVersionEditorModal'
import ExamQualityModal from '../../exam-management/components/ExamQualityModal'
import {
  addAssessmentQuestion,
  cloneAssessmentVersion,
  createAssessmentSection,
  createAssessmentVersion,
  deleteAssessmentSection,
  deleteAssessmentVersion,
  executeRandomQuestions,
  getApiMessage,
  getAssessment,
  getAssessmentVersion,
  previewRandomQuestions,
  publishAssessmentVersion,
  removeAssessmentQuestion,
  reorderAssessmentQuestions,
  reorderAssessmentSections,
  retireAssessmentVersion,
  updateAssessment,
  updateAssessmentQuestion,
  updateAssessmentSection,
  updateAssessmentVersion,
  validateAssessmentVersion,
  checkAssessmentVersionQuality,
} from '../services/assessmentService'
import {
  computeSectionKnowledgeDifficultyStats,
  computeSectionStats,
  computeVersionStats,
  formatCandidateRange,
  formatDateTime,
  formatGradeRange,
  getAssessmentStatusLabel,
  getAssessmentTypeLabel,
  getEntityId,
  getQuestionDisplayModeLabel,
  getQuestionDifficultyLabel,
  getQuestionTypeLabel,
  getRuntimeConfigSummary,
  getStatusBadgeColor,
  getVersionStatusLabel,
  truncateText,
} from '../components/assessmentUi'

const TABS = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'versions', label: 'Phiên bản' },
  { key: 'structure', label: 'Cấu trúc đề' },
  { key: 'speaking-config', label: 'Cấu hình Speaking' },
  { key: 'placement-rules', label: 'Quy tắc xếp mức' },
  { key: 'preview', label: 'Xem trước' },
]

function buildCloneDraft(version) {
  if (!version) return null
  return {
    ...version,
    code: version.code ? `${version.code}-COPY` : '',
    version: Number(version.version || 0) + 1,
    title: version.title ? `${version.title} (copy)` : '',
    versionStatus: 'draft',
  }
}

function sortByOrder(rows, field = 'order') {
  return [...(Array.isArray(rows) ? rows : [])].sort((left, right) => {
    const leftOrder = Number(left?.[field] ?? 0)
    const rightOrder = Number(right?.[field] ?? 0)
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
    const leftCreatedAt = String(left?.createdAt || '')
    const rightCreatedAt = String(right?.createdAt || '')
    if (leftCreatedAt && rightCreatedAt && leftCreatedAt !== rightCreatedAt) return leftCreatedAt.localeCompare(rightCreatedAt)
    return String(getEntityId(left) || '').localeCompare(String(getEntityId(right) || ''))
  })
}

function moveItem(rows, id, direction) {
  const ordered = sortByOrder(rows)
  const index = ordered.findIndex((item) => String(getEntityId(item)) === String(id))
  if (index < 0) return []
  const targetIndex = direction === 'up' ? index - 1 : index + 1
  if (targetIndex < 0 || targetIndex >= ordered.length) return []
  const swapped = [...ordered]
  const temp = swapped[index]
  swapped[index] = swapped[targetIndex]
  swapped[targetIndex] = temp
  return swapped.map((item, itemIndex) => ({ id: getEntityId(item), order: itemIndex + 1 }))
}

function getSectionReorderErrorMessage(error) {
  const message = getApiMessage(error, 'Không sắp xếp lại được các phần thi')
  if (message === 'Only draft assessment versions can be structurally modified') return 'Phiên bản đã xuất bản, không thể thay đổi cấu trúc.'
  if (message === 'items must contain at least one section reorder entry') return 'Không có dữ liệu phần thi để sắp xếp lại.'
  if (message === 'items must include every section in the assessment version exactly once') return 'Danh sách phần thi gửi lên không đầy đủ hoặc đã bị lệch trạng thái. Vui lòng tải lại trang.'
  if (message === 'Duplicate section id in reorder payload') return 'Danh sách phần thi gửi lên bị trùng. Vui lòng tải lại trang và thử lại.'
  if (message === 'Duplicate order value in reorder payload') return 'Thứ tự phần thi gửi lên không hợp lệ. Vui lòng tải lại trang và thử lại.'
  if (message === 'Section does not belong to the specified assessment version') return 'Phần thi không còn thuộc phiên bản hiện tại. Vui lòng tải lại trang.'
  return message
}

function getVersionSaveErrorMessage(error) {
  const message = getApiMessage(error, 'Không lưu được phiên bản')
  if (message === 'PUBLISHED_VERSION_STRUCTURAL_UPDATE_NOT_ALLOWED') return 'Phiên bản đã phát hành chỉ cho phép chỉnh sửa thông tin mô tả. Hãy tạo phiên bản mới nếu cần thay đổi cấu hình bài thi.'
  if (message === 'Retired assessment versions cannot be modified.') return 'Phiên bản đã ngừng sử dụng hiện không cho phép chỉnh sửa.'
  return message
}

function getNextQuestionOrder(rows) {
  return (Array.isArray(rows) ? rows : []).reduce((maxOrder, item) => Math.max(maxOrder, Number(item?.order || 0)), 0) + 1
}

function VersionSummaryCard({ version, isSelected, onSelect }) {
  const stats = computeVersionStats(version)
  return (
    <CCard className={`border ${isSelected ? 'border-primary' : ''}`}>
      <CCardBody>
        <div className='d-flex justify-content-between align-items-start gap-3 flex-wrap mb-2'>
          <div>
            <div className='fw-semibold'>{version.title || version.code}</div>
            <div className='small text-body-secondary'>{`${version.code} · v${version.version}`}</div>
          </div>
          <CBadge color={getStatusBadgeColor(version.versionStatus)}>{getVersionStatusLabel(version.versionStatus)}</CBadge>
        </div>
        <div className='small text-body-secondary mb-2'>{`${stats.totalSections} phần · ${stats.totalQuestions} câu · ${stats.totalPoints} điểm`}</div>
        <div className='small text-body-secondary mb-3'>{`${formatGradeRange(version)} · ${formatCandidateRange(version)}`}</div>
        <CButton size='sm' color={isSelected ? 'primary' : 'secondary'} variant={isSelected ? undefined : 'outline'} onClick={onSelect}>Chọn phiên bản</CButton>
      </CCardBody>
    </CCard>
  )
}

function SectionCard({ section, currentVersionIsDraft, savingSection = false, onEdit, onDelete, onMoveUp, onMoveDown, onSaveQuestionOrders, onAddQuestions, onAddRandomQuestions, onEditQuestion, onRemoveQuestion, onMoveQuestionUp, onMoveQuestionDown }) {
  const sourceQuestions = useMemo(() => sortByOrder(section?.assessmentQuestions), [section])
  const [orderDrafts, setOrderDrafts] = useState({})

  useEffect(() => {
    setOrderDrafts(Object.fromEntries(sourceQuestions.map((item) => [String(getEntityId(item)), String(item?.order ?? '')])))
  }, [section])

  const questions = [...sourceQuestions].sort((left, right) => {
    const leftOrder = Number(orderDrafts[String(getEntityId(left))] ?? left?.order ?? 0)
    const rightOrder = Number(orderDrafts[String(getEntityId(right))] ?? right?.order ?? 0)
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
    const leftCreatedAt = String(left?.createdAt || '')
    const rightCreatedAt = String(right?.createdAt || '')
    if (leftCreatedAt && rightCreatedAt && leftCreatedAt !== rightCreatedAt) return leftCreatedAt.localeCompare(rightCreatedAt)
    return String(getEntityId(left) || '').localeCompare(String(getEntityId(right) || ''))
  })
  const stats = computeSectionStats({ assessmentQuestions: questions })
  const knowledgeDifficultyStats = useMemo(
    () => computeSectionKnowledgeDifficultyStats({ assessmentQuestions: questions }),
    [questions],
  )
  const sortedKnowledgeDifficultyStats = useMemo(() => {
    const difficultyRank = { easy: 1, medium: 2, hard: 3, unclassified: 4 }
    return [...knowledgeDifficultyStats].sort((left, right) => {
      const leftKnowledge = String(left?.knowledgeNodeTitle || '')
      const rightKnowledge = String(right?.knowledgeNodeTitle || '')
      const knowledgeCompare = leftKnowledge.localeCompare(rightKnowledge, 'vi')
      if (knowledgeCompare !== 0) return knowledgeCompare
      const leftRank = difficultyRank[String(left?.difficulty || '').toLowerCase()] || 99
      const rightRank = difficultyRank[String(right?.difficulty || '').toLowerCase()] || 99
      if (leftRank !== rightRank) return leftRank - rightRank
      return String(left?.difficulty || '').localeCompare(String(right?.difficulty || ''), 'vi')
    })
  }, [knowledgeDifficultyStats])
  const knowledgeDifficultyTotals = useMemo(
    () => sortedKnowledgeDifficultyStats.reduce((acc, item) => ({
      questionCount: acc.questionCount + Number(item?.questionCount || 0),
      totalScore: acc.totalScore + Number(item?.totalScore || 0),
    }), { questionCount: 0, totalScore: 0 }),
    [sortedKnowledgeDifficultyStats],
  )
  const hasOrderChanges = questions.some((item) => String(orderDrafts[String(getEntityId(item))] ?? '') !== String(item?.order ?? ''))

  function formatCompactNumber(value) {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return '0'
    if (Number.isInteger(parsed)) return String(parsed)
    return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 }).format(parsed)
  }

  function buildOrderItems() {
    return questions.map((item) => ({
      id: getEntityId(item),
      order: Number(orderDrafts[String(getEntityId(item))] ?? item?.order ?? 0),
    }))
  }

  return (
    <CCard className='ai-card'>
      <CCardHeader className='d-flex justify-content-between align-items-start gap-3 flex-wrap'>
        <div>
          <div className='fw-semibold'>{`${section.code || ''} · ${section.title || ''}`}</div>
          <div className='small text-body-secondary'>{`${stats.totalQuestions} câu hỏi · ${stats.totalPoints} điểm`}</div>
          {section.skill?.title ? <div className='small text-body-secondary'>{`Kỹ năng: ${section.skill.title}`}</div> : null}
          <div className='small text-body-secondary'>{`Stimulus chung: ${section.stimulus?.title || section.stimulus?.code || 'Không'}`}</div>
          <div className='small text-body-secondary'>{`Số lần nghe: ${section.listenLimit || section.audioPlayLimit || 'Theo câu hỏi'}`}</div>
          <div className='small text-body-secondary'>{`Hiển thị: ${getQuestionDisplayModeLabel(section.questionDisplayMode)}`}</div>
          <div className='small text-body-secondary'>{section.shuffleQuestions ? '↝ Xáo trộn câu hỏi' : 'Thứ tự cố định'}</div>
          <div className='small text-body-secondary'>{`Hướng dẫn: ${section.instruction ? 'Có' : 'Không'}`}</div>
          <div className='small text-body-secondary'>{`Ảnh hướng dẫn: ${section.instructionImageAsset ? 'Có' : 'Không'}`}</div>
        </div>
        <div className='d-flex gap-2 flex-wrap'>
          <CButton size='sm' color='secondary' variant='outline' onClick={onMoveUp} disabled={!currentVersionIsDraft || savingSection}>Lên</CButton>
          <CButton size='sm' color='secondary' variant='outline' onClick={onMoveDown} disabled={!currentVersionIsDraft || savingSection}>Xuống</CButton>
          <CButton size='sm' color='primary' variant='outline' onClick={() => onSaveQuestionOrders(buildOrderItems())} disabled={!currentVersionIsDraft || !hasOrderChanges || savingSection}>Lưu thứ tự</CButton>
          <CButton size='sm' color='info' variant='outline' onClick={onAddQuestions} disabled={!currentVersionIsDraft || savingSection}>+ Câu hỏi</CButton>
          <CButton size='sm' color='warning' variant='outline' onClick={onAddRandomQuestions} disabled={!currentVersionIsDraft || savingSection}>+ Câu hỏi ngẫu nhiên</CButton>
          <CButton size='sm' color='secondary' variant='outline' onClick={onEdit} disabled={!currentVersionIsDraft || savingSection}>Sửa phần</CButton>
          <CButton size='sm' color='danger' variant='outline' onClick={onDelete} disabled={!currentVersionIsDraft || savingSection}>Xóa phần</CButton>
        </div>
      </CCardHeader>
      <CCardBody>
        {section.description ? <div className='small mb-2'>{truncateText(section.description, 180)}</div> : null}
        {questions.length > 0 && sortedKnowledgeDifficultyStats.length > 0 ? (
          <div className='mb-3'>
            <div className='fw-semibold small mb-2'>Phân bố kiến thức và độ khó</div>
            <div style={{ overflowX: 'auto' }}>
              <CTable bordered hover responsive small className='mb-0 align-middle'>
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell style={{ width: 64 }}>STT</CTableHeaderCell>
                    <CTableHeaderCell>Khối kiến thức</CTableHeaderCell>
                    <CTableHeaderCell style={{ minWidth: 140 }}>Độ khó</CTableHeaderCell>
                    <CTableHeaderCell className='text-end' style={{ width: 120 }}>Số câu</CTableHeaderCell>
                    <CTableHeaderCell className='text-end' style={{ width: 140 }}>Tổng điểm</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {sortedKnowledgeDifficultyStats.map((item, index) => (
                    <CTableRow key={item.key}>
                      <CTableDataCell>{index + 1}</CTableDataCell>
                      <CTableDataCell style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>
                        {item.knowledgeNodeTitle}
                      </CTableDataCell>
                      <CTableDataCell>{getQuestionDifficultyLabel(item.difficulty)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{formatCompactNumber(item.questionCount)}</CTableDataCell>
                      <CTableDataCell className='text-end'>{formatCompactNumber(item.totalScore)}</CTableDataCell>
                    </CTableRow>
                  ))}
                  <CTableRow>
                    <CTableDataCell colSpan={3} className='fw-semibold text-end'>Tổng cộng</CTableDataCell>
                    <CTableDataCell className='text-end fw-semibold'>{formatCompactNumber(knowledgeDifficultyTotals.questionCount)}</CTableDataCell>
                    <CTableDataCell className='text-end fw-semibold'>{formatCompactNumber(knowledgeDifficultyTotals.totalScore)}</CTableDataCell>
                  </CTableRow>
                </CTableBody>
              </CTable>
            </div>
          </div>
        ) : null}
        {questions.length === 0 ? <div className='text-body-secondary'>Chưa có câu hỏi trong phần này.</div> : (
          <div className='d-grid gap-3'>
            {questions.map((item, index) => (
              <div key={getEntityId(item) || `${section.code}-${index}`} className='border rounded-3 p-3'>
                <div className='d-flex justify-content-between align-items-start gap-3 flex-wrap mb-2'>
                  <div>
                    <div className='d-flex align-items-center gap-2 flex-wrap mb-1'>
                      <CFormInput
                        type='number'
                        min={1}
                        value={orderDrafts[String(getEntityId(item))] ?? item?.order ?? ''}
                        onChange={(event) => setOrderDrafts((prev) => ({ ...prev, [String(getEntityId(item))]: event.target.value }))}
                        disabled={!currentVersionIsDraft}
                        style={{ width: 92 }}
                      />
                      <div className='fw-semibold'>{item.question?.code || ''}</div>
                    </div>
                    <div className='small text-body-secondary'>{getQuestionTypeLabel(item.question?.type)}</div>
                  </div>
                  <div className='small text-body-secondary'>{`${item.points || 1} điểm · ${item.required ? 'Bắt buộc' : 'Tùy chọn'}`}</div>
                </div>
                <div className='mb-2'>{truncateText(item.question?.questionText, 180)}</div>
                <div className='small text-body-secondary mb-3'>{getRuntimeConfigSummary(item)}</div>
                <div className='d-flex gap-2 flex-wrap'>
                  <CButton size='sm' color='secondary' variant='outline' onClick={onMoveQuestionUp(item)} disabled={!currentVersionIsDraft || index === 0}>Lên</CButton>
                  <CButton size='sm' color='secondary' variant='outline' onClick={onMoveQuestionDown(item)} disabled={!currentVersionIsDraft || index === questions.length - 1}>Xuống</CButton>
                  <CButton size='sm' color='secondary' variant='outline' onClick={onEditQuestion(item)} disabled={!currentVersionIsDraft}>Cấu hình</CButton>
                  <CButton size='sm' color='danger' variant='outline' onClick={onRemoveQuestion(item)} disabled={!currentVersionIsDraft}>Gỡ khỏi phần</CButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </CCardBody>
    </CCard>
  )
}

export default function AssessmentDetailPage() {
  const navigate = useNavigate()
  const { id } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const [bootstrap, setBootstrap] = useState(null)
  const [assessment, setAssessment] = useState(null)
  const [versionDetail, setVersionDetail] = useState(null)
  const [validation, setValidation] = useState(null)
  const [loading, setLoading] = useState(true)
  const [versionLoading, setVersionLoading] = useState(false)
  const [validationLoading, setValidationLoading] = useState(false)
  const [savingAssessment, setSavingAssessment] = useState(false)
  const [savingVersion, setSavingVersion] = useState(false)
  const [versionCloneMode, setVersionCloneMode] = useState('full')
  const [savingSection, setSavingSection] = useState(false)
  const [savingQuestion, setSavingQuestion] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [validationError, setValidationError] = useState('')
  const [showAssessmentEditor, setShowAssessmentEditor] = useState(false)
  const [showVersionEditor, setShowVersionEditor] = useState(false)
  const [versionEditorMode, setVersionEditorMode] = useState('create')
  const [versionEditorValue, setVersionEditorValue] = useState(null)
  const [showSectionEditor, setShowSectionEditor] = useState(false)
  const [editingSection, setEditingSection] = useState(null)
  const [showQuestionPicker, setShowQuestionPicker] = useState(false)
  const [pickerSection, setPickerSection] = useState(null)
  const [showRandomQuestionPicker, setShowRandomQuestionPicker] = useState(false)
  const [randomPickerSection, setRandomPickerSection] = useState(null)
  const [showQuestionEditor, setShowQuestionEditor] = useState(false)
  const [editingAssessmentQuestion, setEditingAssessmentQuestion] = useState(null)
  const [sectionStimuli, setSectionStimuli] = useState([])
  const [showPreviewQuestionEditor, setShowPreviewQuestionEditor] = useState(false)
  const [previewEditingQuestion, setPreviewEditingQuestion] = useState(null)
  const [previewQuestionGuard, setPreviewQuestionGuard] = useState(null)
  const [loadingPreviewQuestionEditor, setLoadingPreviewQuestionEditor] = useState(false)
  const [savingPreviewQuestion, setSavingPreviewQuestion] = useState(false)
  const [previewQuestionDirty, setPreviewQuestionDirty] = useState(false)
  const [pendingPreviewAnchorId, setPendingPreviewAnchorId] = useState('')
  const [previewScrollRestoreContext, setPreviewScrollRestoreContext] = useState(null)
  const [showQualityModal, setShowQualityModal] = useState(false)
  const [qualityReport, setQualityReport] = useState(null)
  const [qualityLoading, setQualityLoading] = useState(false)

  const requestedTab = String(searchParams.get('tab') || '').trim()
  const selectedVersionId = String(searchParams.get('version') || '').trim()
  const subjects = bootstrap?.subjects || []
  const skills = bootstrap?.skills || []
  const versions = useMemo(() => sortByOrder([...(assessment?.versions || [])], 'version').reverse(), [assessment])
  const currentVersionSummary = useMemo(() => versions.find((item) => String(getEntityId(item)) === String(selectedVersionId)) || versions[0] || null, [selectedVersionId, versions])
  const currentVersionIsDraft = String(versionDetail?.versionStatus || currentVersionSummary?.versionStatus || '').trim() === 'draft'
  const currentVersionCanTest = Boolean(currentVersionSummary) && ['draft', 'published'].includes(String(currentVersionSummary?.versionStatus || '').trim())
  const speakingRequired = (versionDetail || currentVersionSummary)?.requiresSpeaking !== false
  const assessmentSubjectId = String(getEntityId(assessment?.subject) || assessment?.subject?.id || '').trim()
  const crossSubjectQuestionWarnings = useMemo(() => {
    if (!assessmentSubjectId) return []
    const warnings = []
    const sections = Array.isArray(versionDetail?.sections) ? versionDetail.sections : []
    for (const section of sections) {
      const sectionTitle = section?.title || section?.code || `#${getEntityId(section) || ''}`
      const questions = Array.isArray(section?.assessmentQuestions) ? section.assessmentQuestions : []
      for (const item of questions) {
        const question = item?.question
        const questionSubjectId = String(getEntityId(question?.subject) || question?.subject?.id || '').trim()
        if (!questionSubjectId || questionSubjectId === assessmentSubjectId) continue
        warnings.push({
          sectionTitle,
          questionCode: question?.code || `#${getEntityId(question) || ''}`,
          questionSubjectTitle: question?.subject?.title || question?.subject?.code || questionSubjectId,
        })
      }
    }
    return warnings
  }, [assessmentSubjectId, versionDetail?.sections])
  const previewQuestionNotice = useMemo(() => {
    if (!previewQuestionGuard) return ''
    const reasons = Array.isArray(previewQuestionGuard?.reasons) ? previewQuestionGuard.reasons : []
    if (previewQuestionGuard?.blocked) {
      return [`Câu hỏi đang bị khóa chỉnh sửa trực tiếp.`, ...reasons].filter(Boolean).join('\n')
    }
    const references = Array.isArray(previewQuestionGuard?.references?.assessmentQuestions) ? previewQuestionGuard.references.assessmentQuestions : []
    if (references.length === 0) return ''
    const sample = references.slice(0, 3).map((item) => item?.label).filter(Boolean)
    const suffix = references.length > sample.length ? `\n... và ${references.length - sample.length} tham chiếu khác.` : ''
    return `Câu hỏi đang được tham chiếu trong ${references.length} assessment/question.\n${sample.join('\n')}${suffix}`.trim()
  }, [previewQuestionGuard])
  const availableTabs = useMemo(() => TABS.filter((item) => item.key !== 'speaking-config' || speakingRequired), [speakingRequired])
  const activeTab = availableTabs.some((item) => item.key === requestedTab) ? requestedTab : 'overview'

  function buildPreviewQuestionAnchorId({ assessment: assessmentEntity, version, section, question }) {
    const assessmentKey = String(getEntityId(assessmentEntity) || assessmentEntity?.id || 'assessment').trim() || 'assessment'
    const versionKey = String(getEntityId(version) || version?.id || 'version').trim() || 'version'
    const sectionKey = String(getEntityId(section) || section?.id || 'section').trim() || 'section'
    const questionKey = String(getEntityId(question) || question?.id || 'question').trim() || 'question'
    return `preview-${assessmentKey}-${versionKey}-${sectionKey}-${questionKey}`.replace(/[^a-zA-Z0-9_-]/g, '-')
  }

  function getScrollableContainer(element) {
    let current = element?.parentElement || null
    while (current) {
      const style = window.getComputedStyle(current)
      const overflowY = style?.overflowY || ''
      if ((overflowY === 'auto' || overflowY === 'scroll') && current.scrollHeight > current.clientHeight) {
        return current
      }
      current = current.parentElement
    }
    return window
  }

  function restorePreviewAnchorPosition(anchorId, fallbackTop = null) {
    if (!anchorId) return
    const anchorEl = document.getElementById(anchorId)
    if (!anchorEl) {
      if (Number.isFinite(fallbackTop)) window.scrollTo({ top: Number(fallbackTop), behavior: 'auto' })
      return
    }
    const scrollable = getScrollableContainer(anchorEl)
    if (scrollable === window) {
      const top = anchorEl.getBoundingClientRect().top + window.scrollY - 120
      window.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
      return
    }
    const containerRect = scrollable.getBoundingClientRect()
    const anchorRect = anchorEl.getBoundingClientRect()
    const top = scrollable.scrollTop + (anchorRect.top - containerRect.top) - 80
    scrollable.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
  }

  useEffect(() => {
    if (activeTab !== requestedTab) {
      const next = new URLSearchParams(searchParams)
      next.set('tab', activeTab)
      setSearchParams(next, { replace: true })
    }
  }, [activeTab, requestedTab, searchParams, setSearchParams])

  useEffect(() => {
    loadBootstrapAndAssessment()
  }, [id])

  useEffect(() => {
    const targetVersionId = currentVersionSummary ? getEntityId(currentVersionSummary) : ''
    if (!targetVersionId) {
      setVersionDetail(null)
      setValidation(null)
      return
    }
    if (!selectedVersionId || String(selectedVersionId) !== String(targetVersionId)) {
      const next = new URLSearchParams(searchParams)
      next.set('version', String(targetVersionId))
      next.set('tab', activeTab)
      setSearchParams(next, { replace: true })
      return
    }
    loadVersionDetail(targetVersionId)
  }, [currentVersionSummary, selectedVersionId])

  useEffect(() => {
    if (!pendingPreviewAnchorId || !versionDetail || activeTab !== 'preview') return
    const frame = window.requestAnimationFrame(() => {
      restorePreviewAnchorPosition(pendingPreviewAnchorId, previewScrollRestoreContext?.scrollTop ?? null)
      setPendingPreviewAnchorId('')
      setPreviewScrollRestoreContext(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeTab, pendingPreviewAnchorId, previewScrollRestoreContext, versionDetail])

  async function loadBootstrapAndAssessment() {
    setLoading(true)
    setError('')
    try {
      const [bootstrapPayload, stimuliPayload, assessmentPayload] = await Promise.all([
        getLearningManagementBootstrap(),
        getQuestionStimuli({ page: 1, pageSize: 200 }),
        getAssessment(id),
      ])
      setBootstrap(bootstrapPayload)
      setSectionStimuli(Array.isArray(stimuliPayload?.data) ? stimuliPayload.data : [])
      setAssessment(assessmentPayload)
      setSuccess('')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không tải được chi tiết ngân hàng đề'))
    } finally {
      setLoading(false)
    }
  }

  async function loadAssessmentOnly(options = {}) {
    const payload = await getAssessment(id)
    setAssessment(payload)
    const nextVersionId = options.preferredVersionId || selectedVersionId || getEntityId(payload?.versions?.[0])
    if (nextVersionId) {
      const next = new URLSearchParams(searchParams)
      next.set('version', String(nextVersionId))
      next.set('tab', activeTab)
      setSearchParams(next, { replace: true })
    }
    return payload
  }

  async function loadVersionDetail(versionId) {
    setVersionLoading(true)
    setValidation(null)
    setValidationError('')
    try {
      const payload = await getAssessmentVersion(versionId)
      setVersionDetail(payload)
    } catch (requestError) {
      setVersionDetail(null)
      setError(getApiMessage(requestError, 'Không tải được chi tiết phiên bản'))
    } finally {
      setVersionLoading(false)
    }
  }

  async function refreshVersion(versionId = selectedVersionId) {
    await loadAssessmentOnly({ preferredVersionId: versionId })
    if (versionId) await loadVersionDetail(versionId)
  }

  async function runValidation(versionId = selectedVersionId) {
    if (!versionId) return
    setValidationLoading(true)
    setValidationError('')
    try {
      const payload = await validateAssessmentVersion(versionId)
      setValidation(payload)
    } catch (requestError) {
      setValidation(null)
      setValidationError(getApiMessage(requestError, 'Không kiểm tra được phiên bản đề'))
    } finally {
      setValidationLoading(false)
    }
  }

  async function runQualityCheck(versionId = getEntityId(currentVersionSummary)) {
    if (!versionId) return
    setQualityLoading(true)
    setQualityReport(null)
    setShowQualityModal(true)
    try {
      const report = await checkAssessmentVersionQuality(versionId)
      setQualityReport(report)
    } catch (requestError) {
      setQualityReport({
        canUseForExam: false,
        errorCount: 1,
        warningCount: 0,
        totalSections: 0,
        totalQuestions: 0,
        totalPoints: 0,
        errors: [{
          severity: 'error',
          code: 'QUALITY_CHECK_FAILED',
          message: getApiMessage(requestError, 'Không kiểm tra được chất lượng đề'),
        }],
        warnings: [],
      })
    } finally {
      setQualityLoading(false)
    }
  }

  function handleEditQualityQuestion(issue) {
    const sections = Array.isArray(versionDetail?.sections) ? versionDetail.sections : []
    for (const section of sections) {
      const placements = Array.isArray(section?.assessmentQuestions)
        ? section.assessmentQuestions
        : (Array.isArray(section?.questions) ? section.questions : [])
      const placement = placements.find((item) =>
        String(issue?.questionId || '') === String(item?.id || item?.documentId || '')
        || String(issue?.questionDocumentId || '') === String(item?.documentId || '')
      )
      if (!placement) continue
      setShowQualityModal(false)
      setActiveTab('preview')
      void handleEditPreviewQuestion({
        section,
        question: placement?.question || placement,
      })
      return
    }
    setError('Không tìm thấy câu hỏi trong phiên bản đang xem')
  }

  async function handleAssessmentSubmit(payload) {
    setSavingAssessment(true)
    setError('')
    setSuccess('')
    try {
      await updateAssessment(id, payload)
      await loadAssessmentOnly()
      setShowAssessmentEditor(false)
      setSuccess('Đã cập nhật thông tin đề')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không cập nhật được đề'))
      throw requestError
    } finally {
      setSavingAssessment(false)
    }
  }

  async function handleVersionSubmit(payload) {
    setSavingVersion(true)
    setError('')
    setSuccess('')
    try {
      let savedVersion = null
      if (versionEditorMode === 'edit' && versionEditorValue) {
        savedVersion = await updateAssessmentVersion(getEntityId(versionEditorValue), payload)
      } else if (versionEditorMode === 'clone' && versionDetail) {
        savedVersion = await cloneAssessmentVersion(getEntityId(versionDetail), { ...payload, mode: versionCloneMode })
      } else {
        savedVersion = await createAssessmentVersion({ ...payload, assessment: getEntityId(assessment) })
      }
      const savedVersionId = getEntityId(savedVersion)
      await refreshVersion(savedVersionId)
      setShowVersionEditor(false)
      setVersionEditorValue(null)
      setSuccess(
        versionEditorMode === 'edit'
          ? 'Đã cập nhật phiên bản'
          : versionEditorMode === 'clone'
            ? (versionCloneMode === 'structure_only' ? 'Đã nhân bản cấu trúc phiên bản' : 'Đã nhân bản đầy đủ phiên bản')
            : 'Đã tạo phiên bản mới',
      )
    } catch (requestError) {
      setError(getVersionSaveErrorMessage(requestError))
      throw requestError
    } finally {
      setSavingVersion(false)
    }
  }

  async function handlePublishVersion() {
    if (!versionDetail) return
    setSavingVersion(true)
    setError('')
    setSuccess('')
    try {
      await publishAssessmentVersion(getEntityId(versionDetail))
      await refreshVersion(getEntityId(versionDetail))
      setSuccess('Đã publish phiên bản')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không publish được phiên bản'))
    } finally {
      setSavingVersion(false)
    }
  }

  async function handleRetireVersion() {
    if (!versionDetail) return
    if (!window.confirm(`Ngừng sử dụng phiên bản ${versionDetail.code}?`)) return
    setSavingVersion(true)
    setError('')
    setSuccess('')
    try {
      await retireAssessmentVersion(getEntityId(versionDetail))
      await refreshVersion(getEntityId(versionDetail))
      setSuccess('Đã ngừng sử dụng phiên bản')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thể retire phiên bản'))
    } finally {
      setSavingVersion(false)
    }
  }

  async function handleDeleteVersion() {
    if (!currentVersionSummary) return
    if (!window.confirm(`Xóa phiên bản ${currentVersionSummary.code}?`)) return
    setSavingVersion(true)
    setError('')
    setSuccess('')
    try {
      await deleteAssessmentVersion(getEntityId(currentVersionSummary))
      const payload = await loadAssessmentOnly()
      const nextVersionId = getEntityId(payload?.versions?.[0])
      if (nextVersionId) await loadVersionDetail(nextVersionId)
      else setVersionDetail(null)
      setSuccess('Đã xóa phiên bản draft')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không xóa được phiên bản'))
    } finally {
      setSavingVersion(false)
    }
  }

  async function handleSectionSubmit(payload) {
    setSavingSection(true)
    setError('')
    setSuccess('')
    try {
      if (editingSection) {
        await updateAssessmentSection(getEntityId(editingSection), payload)
      } else {
        const orderedSections = sortByOrder(versionDetail?.sections)
        await createAssessmentSection(getEntityId(versionDetail), { ...payload, order: payload.order || orderedSections.length + 1 })
      }
      await refreshVersion(getEntityId(versionDetail))
      setShowSectionEditor(false)
      setEditingSection(null)
      setSuccess(editingSection ? 'Đã cập nhật phần thi' : 'Đã tạo phần thi')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không lưu được phần thi'))
      throw requestError
    } finally {
      setSavingSection(false)
    }
  }

  async function handleDeleteSection(section) {
    if (!window.confirm(`Xóa phần ${section.code || section.title}?`)) return
    setSavingSection(true)
    setError('')
    setSuccess('')
    try {
      await deleteAssessmentSection(getEntityId(section))
      await refreshVersion(getEntityId(versionDetail))
      setSuccess('Đã xóa phần thi')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không xóa được phần thi'))
    } finally {
      setSavingSection(false)
    }
  }

  async function handleMoveSection(section, direction) {
    if (savingSection) return
    const items = moveItem(versionDetail?.sections, getEntityId(section), direction)
    if (items.length === 0) return
    setSavingSection(true)
    setError('')
    try {
      await reorderAssessmentSections(getEntityId(versionDetail), items)
      await refreshVersion(getEntityId(versionDetail))
    } catch (requestError) {
      setError(getSectionReorderErrorMessage(requestError))
    } finally {
      setSavingSection(false)
    }
  }

  async function handleAddQuestions({ questionIds, defaults }) {
    if (!pickerSection) return
    setSavingQuestion(true)
    setError('')
    setSuccess('')
    try {
      const sectionId = getEntityId(pickerSection)
      const existingQuestions = sortByOrder(pickerSection.assessmentQuestions)
      const baseOrder = getNextQuestionOrder(existingQuestions)
      for (let index = 0; index < questionIds.length; index += 1) {
        await addAssessmentQuestion(sectionId, {
          section: sectionId,
          question: questionIds[index],
          order: baseOrder + index,
          points: Number(defaults.points || 1),
          required: defaults.required,
          audioPlayLimit: defaults.audioPlayLimit === '' ? null : Number(defaults.audioPlayLimit),
          allowSeek: defaults.allowSeek,
          minListenRatioBeforeAnswer: defaults.minListenRatioBeforeAnswer ?? null,
          minWords: defaults.minWords === '' ? null : Number(defaults.minWords),
          maxWords: defaults.maxWords === '' ? null : Number(defaults.maxWords),
        })
      }
      await refreshVersion(getEntityId(versionDetail))
      setShowQuestionPicker(false)
      setPickerSection(null)
      setSuccess(`Đã thêm ${questionIds.length} câu hỏi vào phần thi`)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thêm được câu hỏi vào phần thi'))
      throw requestError
    } finally {
      setSavingQuestion(false)
    }
  }

  async function handleAddRandomQuestions(payload) {
    if (!randomPickerSection) return
    setSavingQuestion(true)
    setError('')
    setSuccess('')
    try {
      const sectionId = getEntityId(randomPickerSection)
      const result = await executeRandomQuestions(sectionId, payload)
      await refreshVersion(getEntityId(versionDetail))
      setShowRandomQuestionPicker(false)
      setRandomPickerSection(null)
      setSuccess(`Đã thêm ${result?.totalAdded || 0} câu hỏi ngẫu nhiên vào phần thi`)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không thêm được câu hỏi ngẫu nhiên vào phần thi'))
      throw requestError
    } finally {
      setSavingQuestion(false)
    }
  }

  async function handlePreviewRandomQuestions(sectionId, payload) {
    return previewRandomQuestions(sectionId, payload)
  }

  async function handleEditPreviewQuestion(context) {
    if (!context?.question) return
    const questionRef = context.question.documentId || context.question.id || getEntityId(context.question)
    if (!questionRef) {
      setError('Không xác định được câu hỏi cần chỉnh sửa')
      return
    }

    const anchorId = context.anchorId || buildPreviewQuestionAnchorId({
      assessment,
      version: versionDetail || currentVersionSummary,
      section: context.section,
      question: context.question,
    })
    const anchorEl = anchorId ? document.getElementById(anchorId) : null
    const scrollable = anchorEl ? getScrollableContainer(anchorEl) : window
    const scrollTop = scrollable === window ? window.scrollY : scrollable.scrollTop

    setLoadingPreviewQuestionEditor(true)
    setError('')
    setPreviewQuestionGuard(null)
    try {
      const [question, protection] = await Promise.all([
        getQuestionById(questionRef),
        getQuestionUsageProtection(questionRef),
      ])
      if (!question) {
        throw new Error('Không tải được dữ liệu câu hỏi để chỉnh sửa')
      }
      setPreviewEditingQuestion(question)
      setPreviewQuestionGuard(protection || null)
      setPreviewScrollRestoreContext({
        assessmentId: getEntityId(assessment) || null,
        versionId: getEntityId(versionDetail || currentVersionSummary) || null,
        sectionId: getEntityId(context.section) || null,
        questionId: getEntityId(context.question) || null,
        anchorId,
        scrollTop,
      })
      setShowPreviewQuestionEditor(true)
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không tải được câu hỏi để chỉnh sửa'))
    } finally {
      setLoadingPreviewQuestionEditor(false)
    }
  }

  function handleClosePreviewQuestionEditor() {
    if (savingPreviewQuestion || loadingPreviewQuestionEditor) return
    if (previewQuestionDirty && !window.confirm('Bạn có thay đổi chưa lưu. Đóng mà không lưu?')) return
    setShowPreviewQuestionEditor(false)
    setPreviewEditingQuestion(null)
    setPreviewQuestionGuard(null)
    setPreviewQuestionDirty(false)
  }

  async function handleSubmitPreviewQuestion(payload) {
    if (!previewEditingQuestion) return
    setSavingPreviewQuestion(true)
    setError('')
    setSuccess('')
    try {
      const questionRef = previewEditingQuestion.documentId || previewEditingQuestion.id || getEntityId(previewEditingQuestion)
      await updateQuestion(questionRef, payload)
      await refreshVersion(getEntityId(versionDetail || currentVersionSummary))
      setShowPreviewQuestionEditor(false)
      setPreviewQuestionDirty(false)
      setPreviewEditingQuestion(null)
      setPreviewQuestionGuard(null)
      setPendingPreviewAnchorId(previewScrollRestoreContext?.anchorId || '')
      setSuccess('Đã cập nhật câu hỏi từ tab xem trước')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không lưu được câu hỏi'))
      throw requestError
    } finally {
      setSavingPreviewQuestion(false)
    }
  }

  async function handleQuestionSubmit(payload) {
    if (!editingAssessmentQuestion) return
    setSavingQuestion(true)
    setError('')
    setSuccess('')
    try {
      await updateAssessmentQuestion(getEntityId(editingAssessmentQuestion), payload)
      await refreshVersion(getEntityId(versionDetail))
      setShowQuestionEditor(false)
      setEditingAssessmentQuestion(null)
      setSuccess('Đã cập nhật cấu hình câu hỏi trong đề')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không lưu được cấu hình câu hỏi'))
      throw requestError
    } finally {
      setSavingQuestion(false)
    }
  }

  async function handleRemoveQuestion(item) {
    if (!window.confirm(`Gỡ câu hỏi ${item.question?.code || ''} khỏi phần thi?`)) return
    setSavingQuestion(true)
    setError('')
    setSuccess('')
    try {
      await removeAssessmentQuestion(getEntityId(item))
      await refreshVersion(getEntityId(versionDetail))
      setSuccess('Đã gỡ câu hỏi khỏi phần thi')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không gỡ được câu hỏi khỏi phần thi'))
    } finally {
      setSavingQuestion(false)
    }
  }

  async function handleMoveQuestion(section, item, direction) {
    const items = moveItem(section?.assessmentQuestions, getEntityId(item), direction)
    if (items.length === 0) return
    setSavingQuestion(true)
    setError('')
    try {
      await reorderAssessmentQuestions(getEntityId(section), items)
      await refreshVersion(getEntityId(versionDetail))
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không sắp xếp lại được câu hỏi'))
    } finally {
      setSavingQuestion(false)
    }
  }

  async function handleSaveQuestionOrders(section, items) {
    if (!Array.isArray(items) || items.length === 0) return
    setSavingQuestion(true)
    setError('')
    setSuccess('')
    try {
      await reorderAssessmentQuestions(getEntityId(section), items)
      await refreshVersion(getEntityId(versionDetail))
      setSuccess('Đã lưu thứ tự câu hỏi')
    } catch (requestError) {
      setError(getApiMessage(requestError, 'Không lưu được thứ tự câu hỏi'))
    } finally {
      setSavingQuestion(false)
    }
  }

  function openCloneVersionEditor(mode) {
    setVersionCloneMode(mode)
    setVersionEditorMode('clone')
    setVersionEditorValue(buildCloneDraft(versionDetail || currentVersionSummary))
    setShowVersionEditor(true)
  }

  if (loading) {
    return <div className='py-4 d-flex align-items-center gap-2'><CSpinner size='sm' /><span>Đang tải ngân hàng đề...</span></div>
  }

  if (!assessment) {
    return <CAlert color='warning'>Không tìm thấy assessment.</CAlert>
  }

  return (
    <>
      <CCard className='mb-4 ai-card'>
        <CCardHeader className='d-flex justify-content-between align-items-start gap-3 flex-wrap'>
          <div>
            <div className='d-flex align-items-center gap-2 flex-wrap mb-2'>
              <CButton color='secondary' variant='outline' size='sm' onClick={() => navigate('/assessments')}>Về danh sách</CButton>
              <CBadge color={getStatusBadgeColor(assessment.status)}>{getAssessmentStatusLabel(assessment.status)}</CBadge>
              <CBadge color='secondary'>{getAssessmentTypeLabel(assessment.assessmentType)}</CBadge>
            </div>
            <div className='fs-4 fw-semibold'>{assessment.name}</div>
            <div className='text-body-secondary'>{assessment.code}</div>
            {assessment.description ? <div className='text-body-secondary mt-2'>{assessment.description}</div> : null}
            <div className='small text-body-secondary mt-2'>{`${assessment.subject?.title || 'Chưa gắn môn học'} · Cập nhật ${formatDateTime(assessment.updatedAt)}`}</div>
          </div>
          <div className='d-flex gap-2 flex-wrap'>
            <CButton color='secondary' variant='outline' onClick={() => setShowAssessmentEditor(true)}>Sửa đề</CButton>
            <CButton color='primary' onClick={() => { setVersionEditorMode('create'); setVersionEditorValue(null); setShowVersionEditor(true) }}>+ Tạo phiên bản</CButton>
          </div>
        </CCardHeader>
      </CCard>

      {error ? <CAlert color='danger'>{error}</CAlert> : null}
      {success ? <CAlert color='success'>{success}</CAlert> : null}

      <CCard className='mb-4 ai-card'>
        <CCardBody>
          <CRow className='g-3 align-items-end'>
            <CCol lg={4} md={6}>
              <CFormLabel>Phiên bản đang xem</CFormLabel>
              <CFormSelect value={getEntityId(currentVersionSummary)} onChange={(event) => {
                const next = new URLSearchParams(searchParams)
                next.set('version', event.target.value)
                next.set('tab', activeTab)
                setSearchParams(next)
              }}>
                {versions.length === 0 ? <option value=''>Chưa có phiên bản</option> : versions.map((item) => <option key={getEntityId(item)} value={getEntityId(item)}>{`${item.code} · v${item.version} · ${getVersionStatusLabel(item.versionStatus)}`}</option>)}
              </CFormSelect>
            </CCol>
            {currentVersionSummary ? (
              <CCol lg={8} md={6}>
                <div className='d-flex gap-2 flex-wrap justify-content-md-end'>
                  <CButton color='secondary' variant='outline' onClick={() => { setVersionEditorMode('edit'); setVersionEditorValue(versionDetail || currentVersionSummary); setShowVersionEditor(true) }} disabled={!currentVersionSummary}>Sửa phiên bản</CButton>
                  <CDropdown>
                    <CDropdownToggle color='secondary' variant='outline' disabled={!currentVersionSummary || savingVersion}>Nhân bản</CDropdownToggle>
                    <CDropdownMenu>
                      <CDropdownItem onClick={() => openCloneVersionEditor('structure_only')}>
                        Nhân bản cấu trúc
                        <div className='small text-body-secondary'>Sao chép các phần thi và cấu hình, không sao chép câu hỏi.</div>
                      </CDropdownItem>
                      <CDropdownItem onClick={() => openCloneVersionEditor('full')}>
                        Nhân bản đầy đủ
                        <div className='small text-body-secondary'>Sao chép toàn bộ cấu trúc, câu hỏi, điểm số và cấu hình.</div>
                      </CDropdownItem>
                    </CDropdownMenu>
                  </CDropdown>
                  <CButton color='info' variant='outline' onClick={() => navigate(`/assessment-runner/start/${getEntityId(currentVersionSummary)}`)} disabled={!currentVersionCanTest} title={currentVersionCanTest ? 'Chạy thử phiên bản hiện tại bằng Assessment Runner. Dữ liệu thử không tính vào kết quả thật.' : 'Chưa có phiên bản hợp lệ để làm thử.'}>Làm thử</CButton>
                  <CButton color='warning' variant='outline' onClick={() => runQualityCheck(getEntityId(currentVersionSummary))} disabled={!currentVersionSummary}>Kiểm tra đề</CButton>
                  <CButton color='success' variant='outline' onClick={handlePublishVersion} disabled={!currentVersionIsDraft || savingVersion || !versionDetail}>Publish</CButton>
                  <CButton color='warning' variant='outline' onClick={handleRetireVersion} disabled={savingVersion || !versionDetail}>Retire</CButton>
                  <CButton color='danger' variant='outline' onClick={handleDeleteVersion} disabled={!currentVersionIsDraft || savingVersion || !currentVersionSummary}>Xóa version</CButton>
                </div>
              </CCol>
            ) : null}
          </CRow>
        </CCardBody>
      </CCard>

      <CNav variant='tabs' className='mb-4 flex-nowrap overflow-auto'>
        {availableTabs.map((tab) => (
          <CNavItem key={tab.key}>
            <CNavLink active={tab.key === activeTab} href={`/assessments/${id}?tab=${encodeURIComponent(tab.key)}${currentVersionSummary ? `&version=${encodeURIComponent(getEntityId(currentVersionSummary))}` : ''}`} onClick={(event) => {
              event.preventDefault()
              const next = new URLSearchParams(searchParams)
              next.set('tab', tab.key)
              if (currentVersionSummary) next.set('version', String(getEntityId(currentVersionSummary)))
              setSearchParams(next)
            }}>{tab.label}</CNavLink>
          </CNavItem>
        ))}
      </CNav>

      {activeTab === 'overview' ? (
        <div className='d-grid gap-4'>
          <CRow className='g-4'>
            <CCol lg={8}>
              <CCard className='ai-card h-100'>
                <CCardHeader><strong>Thông tin assessment</strong></CCardHeader>
                <CCardBody>
                  <div className='d-grid gap-2'>
                    <div><strong>Mã đề:</strong> {assessment.code}</div>
                    <div><strong>Tên đề:</strong> {assessment.name}</div>
                    <div><strong>Loại đề:</strong> {getAssessmentTypeLabel(assessment.assessmentType)}</div>
                    <div><strong>Môn học:</strong> {assessment.subject?.title || '-'}</div>
                    <div><strong>Trạng thái:</strong> {getAssessmentStatusLabel(assessment.status)}</div>
                    <div><strong>Số phiên bản:</strong> {versions.length}</div>
                  </div>
                </CCardBody>
              </CCard>
            </CCol>
            <CCol lg={4}>
              <CCard className='ai-card h-100'>
                <CCardHeader><strong>Phiên bản đang chọn</strong></CCardHeader>
                <CCardBody>
                  {!currentVersionSummary ? <div className='text-body-secondary'>Chưa có phiên bản nào.</div> : versionLoading ? <div className='d-flex align-items-center gap-2'><CSpinner size='sm' /><span>Đang tải phiên bản...</span></div> : (
                    <>
                      <div className='fw-semibold'>{currentVersionSummary.title || currentVersionSummary.code}</div>
                      <div className='small text-body-secondary mb-2'>{`${currentVersionSummary.code} · v${currentVersionSummary.version}`}</div>
                      <div className='small text-body-secondary'>{formatGradeRange(versionDetail || currentVersionSummary)}</div>
                      <div className='small text-body-secondary'>{formatCandidateRange(versionDetail || currentVersionSummary)}</div>
                      <div className='small text-body-secondary'>{`${(versionDetail || currentVersionSummary)?.durationMinutes || 0} phút`}</div>
                    </>
                  )}
                </CCardBody>
              </CCard>
            </CCol>
          </CRow>
          <AssessmentValidationSummary loading={validationLoading} data={validation} error={validationError} onValidate={() => runValidation(getEntityId(currentVersionSummary))} />
        </div>
      ) : null}

      {activeTab === 'versions' ? (
        <CRow className='g-4'>
          {versions.length === 0 ? <CCol xs={12}><CAlert color='info'>Assessment này chưa có phiên bản nào.</CAlert></CCol> : versions.map((item) => (
            <CCol lg={4} md={6} key={getEntityId(item)}>
              <VersionSummaryCard version={item} isSelected={String(getEntityId(item)) === String(getEntityId(currentVersionSummary))} onSelect={() => {
                const next = new URLSearchParams(searchParams)
                next.set('tab', 'versions')
                next.set('version', String(getEntityId(item)))
                setSearchParams(next)
              }} />
            </CCol>
          ))}
        </CRow>
      ) : null}

      {activeTab === 'structure' ? (
        <div className='d-grid gap-4'>
          <CCard className='ai-card'>
            <CCardHeader className='d-flex justify-content-between align-items-center gap-2 flex-wrap'>
              <div>
                <strong>Cấu trúc đề</strong>
                {versionDetail ? <span className='small text-body-secondary ms-2'>{`${versionDetail.code} · ${getVersionStatusLabel(versionDetail.versionStatus)}`}</span> : null}
              </div>
              <CButton color='primary' onClick={() => { setEditingSection(null); setShowSectionEditor(true) }} disabled={!versionDetail || !currentVersionIsDraft}>+ Tạo phần thi</CButton>
            </CCardHeader>
            <CCardBody>
              {versionLoading ? <div className='d-flex align-items-center gap-2'><CSpinner size='sm' /><span>Đang tải cấu trúc đề...</span></div> : !versionDetail ? <div className='text-body-secondary'>Chưa có phiên bản để chỉnh sửa.</div> : sortByOrder(versionDetail.sections).length === 0 ? <div className='text-body-secondary'>Phiên bản này chưa có phần thi nào.</div> : (
                <div className='d-grid gap-4'>
                  {crossSubjectQuestionWarnings.length > 0 ? (
                    <CAlert color='warning'>
                      {`Phát hiện ${crossSubjectQuestionWarnings.length} câu hỏi khác môn với Assessment hiện tại. Hệ thống không tự động sửa dữ liệu cũ.`}
                      <ul className='mb-0 mt-2'>
                        {crossSubjectQuestionWarnings.slice(0, 10).map((item, index) => (
                          <li key={`${item.sectionTitle}-${item.questionCode}-${index}`}>
                            {`${item.questionCode} (${item.questionSubjectTitle}) ở phần ${item.sectionTitle}`}
                          </li>
                        ))}
                      </ul>
                    </CAlert>
                  ) : null}
                  {sortByOrder(versionDetail.sections).map((section) => (
                    <SectionCard
                      key={getEntityId(section)}
                      section={section}
                      currentVersionIsDraft={currentVersionIsDraft}
                      savingSection={savingSection}
                      onEdit={() => { setEditingSection(section); setShowSectionEditor(true) }}
                      onDelete={() => handleDeleteSection(section)}
                      onMoveUp={() => handleMoveSection(section, 'up')}
                      onMoveDown={() => handleMoveSection(section, 'down')}
                      onSaveQuestionOrders={(items) => handleSaveQuestionOrders(section, items)}
                      onAddQuestions={() => { setPickerSection(section); setShowQuestionPicker(true) }}
                      onAddRandomQuestions={() => { setRandomPickerSection(section); setShowRandomQuestionPicker(true) }}
                      onEditQuestion={(item) => () => { setEditingAssessmentQuestion({ ...item, section }); setShowQuestionEditor(true) }}
                      onRemoveQuestion={(item) => () => handleRemoveQuestion(item)}
                      onMoveQuestionUp={(item) => () => handleMoveQuestion(section, item, 'up')}
                      onMoveQuestionDown={(item) => () => handleMoveQuestion(section, item, 'down')}
                    />
                  ))}
                </div>
              )}
            </CCardBody>
          </CCard>
        </div>
      ) : null}

      {activeTab === 'speaking-config' ? (
        <AssessmentSpeakingCriteriaTab versionId={getEntityId(versionDetail || currentVersionSummary)} versionStatus={versionDetail?.versionStatus || currentVersionSummary?.versionStatus || ''} />
      ) : null}

      {activeTab === 'placement-rules' ? (
        <AssessmentPlacementRulesTab versionId={getEntityId(versionDetail || currentVersionSummary)} versionStatus={versionDetail?.versionStatus || currentVersionSummary?.versionStatus || ''} />
      ) : null}

      {activeTab === 'preview' ? (
        versionLoading ? <div className='d-flex align-items-center gap-2'><CSpinner size='sm' /><span>Đang tải bản xem trước...</span></div> : (
          <>
            {loadingPreviewQuestionEditor ? <CAlert color='info'>Đang tải dữ liệu câu hỏi...</CAlert> : null}
            <AssessmentPreview
              assessment={assessment}
              version={versionDetail}
              showAdminAnswers
              onEditQuestion={handleEditPreviewQuestion}
              buildQuestionAnchorId={buildPreviewQuestionAnchorId}
              disableEditQuestion={loadingPreviewQuestionEditor || savingPreviewQuestion}
            />
          </>
        )
      ) : null}

      <AssessmentEditorModal visible={showAssessmentEditor} saving={savingAssessment} assessment={assessment} subjects={subjects} onClose={() => { if (!savingAssessment) setShowAssessmentEditor(false) }} onSubmit={handleAssessmentSubmit} />
      <ExamQualityModal
        visible={showQualityModal}
        report={qualityReport}
        loading={qualityLoading}
        onClose={() => setShowQualityModal(false)}
        onEditQuestion={handleEditQualityQuestion}
      />
      <AssessmentVersionEditorModal visible={showVersionEditor} saving={savingVersion} mode={versionEditorMode} cloneMode={versionCloneMode} assessment={assessment} version={versionEditorValue} onClose={() => { if (!savingVersion) { setShowVersionEditor(false); setVersionEditorValue(null) } }} onSubmit={handleVersionSubmit} />
      <AssessmentSectionEditorModal visible={showSectionEditor} saving={savingSection} section={editingSection} versionId={getEntityId(versionDetail || currentVersionSummary)} skills={skills} stimuli={sectionStimuli} assessmentQuestions={editingSection?.assessmentQuestions || []} onClose={() => { if (!savingSection) { setShowSectionEditor(false); setEditingSection(null) } }} onSubmit={handleSectionSubmit} />
      <AssessmentQuestionPickerModal visible={showQuestionPicker} section={pickerSection} assessmentSubject={assessment?.subject || null} bootstrap={bootstrap} saving={savingQuestion} onClose={() => { if (!savingQuestion) { setShowQuestionPicker(false); setPickerSection(null) } }} onAdd={handleAddQuestions} />
      <AssessmentRandomQuestionModal visible={showRandomQuestionPicker} section={randomPickerSection} assessmentSubject={assessment?.subject || null} saving={savingQuestion} onClose={() => { if (!savingQuestion) { setShowRandomQuestionPicker(false); setRandomPickerSection(null) } }} onAdd={handleAddRandomQuestions} onPreview={handlePreviewRandomQuestions} />
      <AssessmentQuestionEditorModal visible={showQuestionEditor} saving={savingQuestion} item={editingAssessmentQuestion} onClose={() => { if (!savingQuestion) { setShowQuestionEditor(false); setEditingAssessmentQuestion(null) } }} onSubmit={handleQuestionSubmit} />
      <QuestionEditorModal
        visible={showPreviewQuestionEditor}
        saving={savingPreviewQuestion}
        bootstrap={bootstrap}
        editingQuestion={previewEditingQuestion}
        questionStimuli={sectionStimuli}
        onClose={handleClosePreviewQuestionEditor}
        onSubmit={handleSubmitPreviewQuestion}
        title={`Chỉnh sửa câu hỏi${previewEditingQuestion?.code ? ` – ${previewEditingQuestion.code}` : ''}`}
        notice={previewQuestionNotice}
        onDirtyChange={setPreviewQuestionDirty}
        confirmCloseOnDirty={false}
        disableSave={Boolean(previewQuestionGuard?.blocked)}
      />
    </>
  )
}
