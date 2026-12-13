import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  CAlert,
  CBadge,
  CButton,
  CCard,
  CCardBody,
  CCardHeader,
  CCol,
  CFormInput,
  CFormCheck,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CNav,
  CNavItem,
  CNavLink,
  CRow,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CTabContent,
  CTabPane,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import SessionExamFormModal from '../components/SessionExamFormModal'
import ApplySessionExamFormsModal from '../components/ApplySessionExamFormsModal'
import AssessmentSessionCandidateImportModal from '../components/AssessmentSessionCandidateImportModal'
import ExamQualityModal from '../components/ExamQualityModal'
import StimulusContent from '../../learning-management/components/StimulusContent'
import { getAssessments, getAssessmentVersions } from '../../assessments/services/assessmentService'
import {
  addSessionCandidateManual,
  checkSessionExamForms,
  confirmApplySessionExamForms,
  createSessionExamForm,
  deleteSessionExamForm,
  finalizeSessionExamForms,
  getAssessmentSession,
  listAssessmentSessions,
  listSessionCandidates,
  listSessionExamForms,
  lookupSessionCandidateLearner,
  previewApplySessionExamForms,
  removeSessionCandidate,
  checkSessionExamFormQuality,
  checkAssessmentSessionFinalization,
  finalizeAssessmentSessionPreparation,
  openExamPrecheck,
  openAssessmentSessionExam,
  closeAssessmentSessionExam,
  getAssessmentSessionMonitoring,
  getAssessmentSessionResults,
  getAssessmentSessionAttemptReview,
  checkAssessmentSessionResultProcessing,
  previewAssessmentSessionResultRescore,
  executeAssessmentSessionResultRescore,
  grantAssessmentSessionRetry,
  publishAssessmentSessionResults,
  regradeAssessmentSessionPendingResults,
} from '../services/examSessionApi'

function normalizeRows(result) {
  if (Array.isArray(result)) return result
  if (Array.isArray(result?.data)) return result.data
  if (Array.isArray(result?.results)) return result.results
  return []
}

function unwrapRelationData(value) {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value[0] || null
  if (value.data && typeof value.data === 'object') return value.data
  return value
}

function getEntityId(value) {
  const normalized = unwrapRelationData(value)
  if (!normalized) return ''
  if (typeof normalized === 'string' || typeof normalized === 'number') return String(normalized)
  if (typeof normalized === 'object') return String(normalized.documentId || normalized.id || '')
  return String(normalized)
}

function getEntityDocumentId(value) {
  const normalized = unwrapRelationData(value)
  if (!normalized || typeof normalized !== 'object') return ''
  return String(normalized.documentId || '').trim()
}

function formatRelationLabel(value, fallback = '—') {
  const normalized = unwrapRelationData(value)
  if (!normalized) return fallback
  if (typeof normalized === 'string' || typeof normalized === 'number') return String(normalized)
  if (typeof normalized === 'object') {
    const direct = normalized.name || normalized.title || normalized.code || normalized.label || normalized.slug || normalized.documentId || normalized.id
    return direct ? String(direct) : fallback
  }
  return fallback
}

function formatStatusLabel(value) {
  const status = String(value || '').toLowerCase()
  const map = {
    draft: 'Nháp',
    ready: 'Sẵn sàng',
    active: 'Đang diễn ra',
    ended: 'Đã kết thúc',
    finalized: 'Đã hoàn tất',
  }
  return map[status] || status || '—'
}

function getReviewItemState(item) {
  const selectedOptionIds = Array.isArray(item?.candidateAnswer?.selectedOptionIds) ? item.candidateAnswer.selectedOptionIds.filter(Boolean) : []
  const hasTextAnswer = String(item?.answerText || '').trim().length > 0
  const hasAnswer = selectedOptionIds.length > 0 || hasTextAnswer
  const status = String(item?.status || '').toLowerCase()
  const isCorrect = item?.isCorrect
  const hasScore = item?.awardedPoints !== null && item?.awardedPoints !== undefined
  const hasProblem = !item?.assessmentQuestionId
    || (hasAnswer && hasScore && isCorrect === null)
    || status === 'error'
    || (status === 'not_scored' && hasAnswer && !item?.manualScoreRequired)

  if (hasProblem) return 'problem'
  if (!hasAnswer) return 'unanswered'
  if (isCorrect === true) return 'correct'
  if (isCorrect === false) return 'wrong'
  return 'problem'
}

const RETRY_REASON_OPTIONS = [
  { value: 'technical_issue', label: 'Sự cố kỹ thuật' },
  { value: 'makeup', label: 'Thi bù' },
  { value: 'improvement', label: 'Thi cải thiện kết quả' },
  { value: 'admin_decision', label: 'Quyết định của cán bộ quản trị' },
  { value: 'other', label: 'Khác' },
]

export default function AssessmentSessionDetailPage() {
  const { id, documentId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const sessionId = id || documentId
  const [row, setRow] = useState(null)
  const [examForms, setExamForms] = useState([])
  const [assessments, setAssessments] = useState([])
  const [versions, setVersions] = useState([])
  const [validationReport, setValidationReport] = useState(null)
  const [showExamFormModal, setShowExamFormModal] = useState(false)
  const [showCandidateImportModal, setShowCandidateImportModal] = useState(false)
  const [showCandidateManualModal, setShowCandidateManualModal] = useState(false)
  const [showApplyFormsModal, setShowApplyFormsModal] = useState(false)
  const [candidateRows, setCandidateRows] = useState([])
  const [candidatePagination, setCandidatePagination] = useState({ page: 1, pageSize: 20, total: 0, pageCount: 1 })
  const [candidateFilter, setCandidateFilter] = useState('')
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [savingCandidate, setSavingCandidate] = useState(false)
  const [lookupCandidateLoading, setLookupCandidateLoading] = useState(false)
  const [manualCandidateForm, setManualCandidateForm] = useState({ studentCode: '' })
  const [manualCandidateLookup, setManualCandidateLookup] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingForms, setLoadingForms] = useState(false)
  const [checkingForms, setCheckingForms] = useState(false)
  const [finalizingForms, setFinalizingForms] = useState(false)
  const [savingForm, setSavingForm] = useState(false)
  const [applyTargetSessions, setApplyTargetSessions] = useState([])
  const [loadingApplyTargets, setLoadingApplyTargets] = useState(false)
  const [previewingApplyForms, setPreviewingApplyForms] = useState(false)
  const [confirmingApplyForms, setConfirmingApplyForms] = useState(false)
  const [applyFormsPreview, setApplyFormsPreview] = useState(null)
  const [applyFormsConfirmResult, setApplyFormsConfirmResult] = useState(null)
  const [applyFormsModalKey, setApplyFormsModalKey] = useState(0)
  const [activeTab, setActiveTab] = useState('overview')
  const [showQualityModal, setShowQualityModal] = useState(false)
  const [qualityReport, setQualityReport] = useState(null)
  const [qualityLoading, setQualityLoading] = useState(false)
  const [showFinalizationModal, setShowFinalizationModal] = useState(false)
  const [finalizationCheck, setFinalizationCheck] = useState(null)
  const [checkingFinalization, setCheckingFinalization] = useState(false)
  const [finalizingPreparation, setFinalizingPreparation] = useState(false)
  const [openPrecheck, setOpenPrecheck] = useState(null)
  const [checkingOpen, setCheckingOpen] = useState(false)
  const [changingOpenStatus, setChangingOpenStatus] = useState(false)
  const [showOpenConfirm, setShowOpenConfirm] = useState(false)
  const [successNotice, setSuccessNotice] = useState('')
  const [monitoring, setMonitoring] = useState(null)
  const [loadingMonitoring, setLoadingMonitoring] = useState(false)
  const [retryCandidate, setRetryCandidate] = useState(null)
  const [retryReasonCode, setRetryReasonCode] = useState('technical_issue')
  const [retryReasonNote, setRetryReasonNote] = useState('')
  const [grantingRetry, setGrantingRetry] = useState(false)
  const [historyCandidate, setHistoryCandidate] = useState(null)
  const [resultsReport, setResultsReport] = useState(null)
  const [loadingResults, setLoadingResults] = useState(false)
  const [publishingResults, setPublishingResults] = useState(false)
  const [showProcessingModal, setShowProcessingModal] = useState(false)
  const [processingReport, setProcessingReport] = useState(null)
  const [checkingResultProcessing, setCheckingResultProcessing] = useState(false)
  const [selectedRegradeAttemptIds, setSelectedRegradeAttemptIds] = useState([])
  const [regradingPendingResults, setRegradingPendingResults] = useState(false)
  const [regradeReport, setRegradeReport] = useState(null)
  const [showAttemptReviewModal, setShowAttemptReviewModal] = useState(false)
  const [attemptReview, setAttemptReview] = useState(null)
  const [loadingAttemptReview, setLoadingAttemptReview] = useState(false)
  const [attemptReviewFilter, setAttemptReviewFilter] = useState('all')
  const [showRescoreModal, setShowRescoreModal] = useState(false)
  const [rescorePreviewReport, setRescorePreviewReport] = useState(null)
  const [selectedRescoreAttemptIds, setSelectedRescoreAttemptIds] = useState([])
  const [loadingRescorePreview, setLoadingRescorePreview] = useState(false)
  const [executingRescore, setExecutingRescore] = useState(false)
  const [rescoreResultReport, setRescoreResultReport] = useState(null)
  const [rescoreReason, setRescoreReason] = useState('Chấm lại do khắc phục lỗi đối chiếu Assessment Answer và scoringSnapshot.')

  async function loadSession() {
    setLoading(true)
    setError('')
    try {
      const result = await getAssessmentSession(sessionId)
      setRow(result)
      return result
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không tải được phiên thi')
    } finally {
      setLoading(false)
    }
  }

  async function loadForms() {
    if (!sessionId) return
    setLoadingForms(true)
    try {
      const result = await listSessionExamForms(sessionId)
      setExamForms(normalizeRows(result))
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không tải được bộ đề thi')
    } finally {
      setLoadingForms(false)
    }
  }

  async function loadCandidates({ page = candidatePagination.page || 1, pageSize = candidatePagination.pageSize || 20, keyword = candidateFilter } = {}) {
    if (!sessionId) return
    setLoadingCandidates(true)
    try {
      const result = await listSessionCandidates(sessionId, {
        page,
        pageSize,
        ...(String(keyword || '').trim() ? { q: String(keyword || '').trim() } : {}),
      })
      setCandidateRows(normalizeRows(result))
      const pagination = result?.meta?.pagination || {}
      setCandidatePagination({
        page: Number(pagination.page || page || 1),
        pageSize: Number(pagination.pageSize || pageSize || 20),
        total: Number(pagination.total || 0),
        pageCount: Number(pagination.pageCount || 1),
      })
    } catch (err) {
      setCandidateRows([])
      setCandidatePagination({ page: 1, pageSize: 20, total: 0, pageCount: 1 })
      setError(err?.response?.data?.error?.message || 'Không tải được danh sách thí sinh')
    } finally {
      setLoadingCandidates(false)
    }
  }

  async function loadMonitoring() {
    if (!sessionId) return
    setLoadingMonitoring(true)
    try {
      const result = await getAssessmentSessionMonitoring(sessionId)
      setMonitoring(result)
    } catch (err) {
      setMonitoring(null)
      setError(err?.response?.data?.error?.message || 'Không tải được dữ liệu theo dõi thi')
    } finally {
      setLoadingMonitoring(false)
    }
  }

  async function loadResults() {
    if (!sessionId) return
    setLoadingResults(true)
    try {
      const result = await getAssessmentSessionResults(sessionId)
      setResultsReport(result || null)
    } catch (err) {
      setResultsReport(null)
      setError(err?.response?.data?.error?.message || 'Không tải được dữ liệu kết quả')
    } finally {
      setLoadingResults(false)
    }
  }

  async function handlePublishResults() {
    if (!sessionId) return
    if (!window.confirm('Công bố kết quả cho thí sinh của phiên thi này?')) return
    setPublishingResults(true)
    setError('')
    setSuccessNotice('')
    try {
      const result = await publishAssessmentSessionResults(sessionId)
      setSuccessNotice(result?.idempotent ? 'Kết quả đã được công bố trước đó.' : 'Đã công bố kết quả cho thí sinh.')
      await Promise.all([loadResults(), loadSession()])
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thể công bố kết quả')
    } finally {
      setPublishingResults(false)
    }
  }

  async function handleCheckResultProcessing() {
    if (!sessionId) return
    setCheckingResultProcessing(true)
    setError('')
    try {
      const result = await checkAssessmentSessionResultProcessing(sessionId)
      setProcessingReport(result || null)
      const eligible = (result?.issues || []).filter((item) => item.canRegrade).map((item) => Number(item.attemptId))
      setSelectedRegradeAttemptIds(eligible)
      setShowProcessingModal(true)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không kiểm tra được trạng thái xử lý kết quả')
    } finally {
      setCheckingResultProcessing(false)
    }
  }

  async function handleRegradePendingResults() {
    if (!sessionId || regradingPendingResults) return
    if (!selectedRegradeAttemptIds.length) {
      setError('Chưa chọn attempt đủ điều kiện chấm bù.')
      return
    }
    if (!window.confirm(`Chấm bù ${selectedRegradeAttemptIds.length} attempt đã chọn?`)) return
    setRegradingPendingResults(true)
    setError('')
    try {
      const result = await regradeAssessmentSessionPendingResults(sessionId, {
        attemptIds: selectedRegradeAttemptIds,
      })
      setRegradeReport(result || null)
      await Promise.all([loadResults(), handleCheckResultProcessing()])
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thể chấm bù các attempt đã chọn')
    } finally {
      setRegradingPendingResults(false)
    }
  }

  async function handleOpenAttemptReview(attemptRef) {
    if (!sessionId || !attemptRef) return
    setLoadingAttemptReview(true)
    setAttemptReviewFilter('all')
    setError('')
    try {
      const result = await getAssessmentSessionAttemptReview(sessionId, attemptRef)
      setAttemptReview(result || null)
      setShowAttemptReviewModal(true)
    } catch (err) {
      setAttemptReview(null)
      setShowAttemptReviewModal(false)
      setError(err?.response?.data?.error?.message || 'Không thể tải chi tiết bài làm')
    } finally {
      setLoadingAttemptReview(false)
    }
  }

  async function handleOpenRescorePreview(attemptIds = []) {
    if (!sessionId) return
    setLoadingRescorePreview(true)
    setError('')
    setRescoreResultReport(null)
    try {
      const payload = Array.isArray(attemptIds) && attemptIds.length ? { attemptIds } : {}
      const result = await previewAssessmentSessionResultRescore(sessionId, payload)
      const rows = Array.isArray(result?.attempts) ? result.attempts : []
      setRescorePreviewReport(result || null)
      setSelectedRescoreAttemptIds(rows.filter((item) => item.canRescore).map((item) => Number(item.attemptId)))
      setShowRescoreModal(true)
    } catch (err) {
      setRescorePreviewReport(null)
      setShowRescoreModal(false)
      setError(err?.response?.data?.error?.message || 'Không thể kiểm tra sai lệch điểm')
    } finally {
      setLoadingRescorePreview(false)
    }
  }

  async function handleExecuteRescore() {
    if (!sessionId || executingRescore) return
    if (!selectedRescoreAttemptIds.length) {
      setError('Chưa chọn attempt đủ điều kiện chấm lại.')
      return
    }
    const rows = Array.isArray(rescorePreviewReport?.attempts) ? rescorePreviewReport.attempts : []
    const selectedPayload = rows
      .filter((item) => selectedRescoreAttemptIds.includes(Number(item.attemptId)))
      .map((item) => ({
        attemptId: Number(item.attemptId),
        expectedResultId: item.currentResultId || null,
        expectedScoredAt: item.currentResultScoredAt || null,
      }))
    if (!selectedPayload.length) {
      setError('Không tìm thấy attempt hợp lệ để chấm lại.')
      return
    }
    if (!window.confirm(`Xác nhận chấm lại ${selectedPayload.length} attempt đã chọn?`)) return
    setExecutingRescore(true)
    setError('')
    try {
      const result = await executeAssessmentSessionResultRescore(sessionId, {
        attempts: selectedPayload,
        reason: String(rescoreReason || '').trim() || undefined,
      })
      setRescoreResultReport(result || null)
      await loadResults()
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thể chấm lại các attempt đã chọn')
    } finally {
      setExecutingRescore(false)
    }
  }

  async function handleGrantRetry() {
    if (!retryCandidate || !retryReasonCode) return
    setGrantingRetry(true)
    setError('')
    try {
      await grantAssessmentSessionRetry(sessionId, {
        candidateId: retryCandidate.candidateId,
        reasonCode: retryReasonCode,
        note: retryReasonNote.trim() || undefined,
      })
      setRetryCandidate(null)
      setRetryReasonCode('technical_issue')
      setRetryReasonNote('')
      setSuccessNotice('Đã cấp lượt thi chính thức mới.')
      await loadMonitoring()
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thể cấp lượt thi lại')
    } finally {
      setGrantingRetry(false)
    }
  }

  useEffect(() => {
    if (sessionId) {
      loadSession()
      loadForms()
      loadCandidates({ page: 1, pageSize: 20, keyword: '' })
    }
  }, [sessionId])

  useEffect(() => {
    if (activeTab === 'monitoring' && sessionId) loadMonitoring()
  }, [activeTab, sessionId])

  useEffect(() => {
    if (activeTab === 'results' && sessionId) loadResults()
  }, [activeTab, sessionId])

  useEffect(() => {
    async function loadAssessmentOptions() {
      if (!row?.subject) {
        setAssessments([])
        return
      }
      try {
        const subjectRef = getEntityId(row.subject)
        const result = await getAssessments({ page: 1, pageSize: 200, subject: subjectRef })
        const normalized = normalizeRows(result)
        const matched = normalized.filter((item) => {
          const subject = item?.subject || item?.subjectRef || null
          const subjectId = getEntityId(subject)
          const subjectDocumentId = subject?.documentId || subject?.id || ''
          return !subjectRef || subjectId === subjectRef || subjectDocumentId === subjectRef || String(subject?.id || '') === String(row.subject?.id || '') || String(subject?.documentId || '') === String(row.subject?.documentId || '')
        })
        setAssessments(matched)
      } catch {
        setAssessments([])
      }
    }
    loadAssessmentOptions()
  }, [row?.subject])

  const sessionFormCount = examForms.length

  const totalQuestions = useMemo(() => {
    return examForms.reduce((sum, item) => sum + Number(item?.questionCount || item?.assessmentVersion?.questionCount || 0), 0)
  }, [examForms])

  const totalPoints = useMemo(() => {
    return examForms.reduce((sum, item) => sum + Number(item?.totalPoints || item?.assessmentVersion?.totalPoints || 0), 0)
  }, [examForms])

  const usedVersionDocumentIds = useMemo(() => {
    return examForms
      .map((item) => getEntityDocumentId(item?.assessmentVersion))
      .filter(Boolean)
  }, [examForms])

  const reviewItems = useMemo(() => {
    return Array.isArray(attemptReview?.review?.reviewItems) ? attemptReview.review.reviewItems : []
  }, [attemptReview])

  const filteredReviewItems = useMemo(() => {
    if (attemptReviewFilter === 'all') return reviewItems
    return reviewItems.filter((item) => getReviewItemState(item) === attemptReviewFilter)
  }, [reviewItems, attemptReviewFilter])

  async function handleOpenExamFormModal() {
    if (!row?.subject) {
      setVersions([])
      setError('Phiên thi chưa có môn học để lọc đề.')
      return
    }
    try {
      const subjectRef = getEntityId(row.subject)
      const [assessmentResult, versionResult] = await Promise.all([
        getAssessments({ page: 1, pageSize: 200, subject: subjectRef }),
        getAssessmentVersions({ page: 1, pageSize: 200 }),
      ])
      const normalizedAssessments = normalizeRows(assessmentResult)
      const filteredAssessments = normalizedAssessments.filter((item) => {
        const subject = item?.subject || null
        const subjectId = getEntityId(subject)
        return !subjectRef || subjectId === subjectRef || String(subject?.id || '') === String(row.subject?.id || '') || String(subject?.documentId || '') === String(row.subject?.documentId || '')
      })
      setAssessments(filteredAssessments)
      setVersions(normalizeRows(versionResult))
      setError(filteredAssessments.length === 0 ? 'Không tìm thấy đề phù hợp với môn học của phiên. Kiểm tra quyền truy cập Assessment, tenant và subject đang khớp.' : '')
      setShowExamFormModal(true)
    } catch (err) {
      setAssessments([])
      setVersions([])
      const status = Number(err?.response?.status || 0)
      const message = status === 403
        ? 'Bạn không có quyền xem dữ liệu đề thi trong tenant hiện tại.'
        : err?.response?.data?.error?.message || err?.message || 'Không tải được danh sách đề thi.'
      setError(message)
      setShowExamFormModal(true)
    }
  }

  async function handleAddExamForm(payload) {
    if (!sessionId) return
    setSavingForm(true)
    setError('')
    try {
      await createSessionExamForm(sessionId, payload)
      setShowExamFormModal(false)
      await Promise.all([loadSession(), loadForms()])
      setValidationReport(null)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thêm được đề thi')
    } finally {
      setSavingForm(false)
    }
  }

  async function handleRemoveExamForm(formId) {
    if (!formId || !window.confirm('Gỡ đề khỏi Phiên thi?')) return
    setError('')
    try {
      await deleteSessionExamForm(formId)
      await Promise.all([loadSession(), loadForms()])
      setValidationReport(null)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không gỡ đề thi được')
    }
  }

  async function handleCheckExamFormQuality(formId) {
    if (!formId) return
    setQualityLoading(true)
    setQualityReport(null)
    setShowQualityModal(true)
    try {
      const report = await checkSessionExamFormQuality(formId)
      setQualityReport(report)
    } catch (err) {
      setQualityReport({
        canUseForExam: false,
        errorCount: 1,
        warningCount: 0,
        errors: [{
          severity: 'error',
          code: 'QUALITY_CHECK_FAILED',
          message: err?.response?.data?.error?.message || 'Không kiểm tra được chất lượng đề',
        }],
        warnings: [],
      })
    } finally {
      setQualityLoading(false)
    }
  }

  async function handleCheckExamForms() {
    if (!sessionId) return
    setCheckingForms(true)
    setError('')
    try {
      const result = await checkSessionExamForms(sessionId)
      setValidationReport(result)
    } catch (err) {
      setValidationReport({ valid: false, errors: [err?.response?.data?.error?.message || 'Không kiểm tra được bộ đề'], warnings: [], forms: [] })
      setError(err?.response?.data?.error?.message || 'Không kiểm tra được bộ đề')
    } finally {
      setCheckingForms(false)
    }
  }

  async function handleFinalizeExamForms() {
    if (!sessionId) return
    setFinalizingForms(true)
    setError('')
    try {
      const draftVersionCodes = examForms
        .filter((item) => String(item?.assessmentVersion?.versionStatus || '').toLowerCase() === 'draft')
        .map((item) => item?.assessmentVersion?.code || item?.assessmentVersion?.title || item?.assessment?.code || 'Version')
      const draftWarning = draftVersionCodes.length > 0
        ? `\n\nLưu ý: Bộ đề đang có version ở trạng thái Bản nháp (${draftVersionCodes.join(', ')}). Snapshot sẽ chốt theo dữ liệu hiện tại tại thời điểm này.`
        : ''
      const confirmText = `Chốt bộ đề sẽ khóa snapshot và chuyển phiên sang ready. Tiếp tục?${draftWarning}`
      if (!window.confirm(confirmText)) return
      const result = await finalizeSessionExamForms(sessionId)
      if (result?.session) {
        setRow(result.session)
      }
      await Promise.all([loadSession(), loadForms()])
      setValidationReport(null)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không chốt được bộ đề')
    } finally {
      setFinalizingForms(false)
    }
  }

  async function handleOpenFinalizationModal() {
    if (!sessionId) return
    setCheckingFinalization(true)
    setError('')
    try {
      const result = await checkAssessmentSessionFinalization(sessionId)
      setFinalizationCheck(result)
      setShowFinalizationModal(true)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không kiểm tra được điều kiện chốt phiên')
    } finally {
      setCheckingFinalization(false)
    }
  }

  async function handleFinalizePreparation() {
    if (!sessionId) return
    setFinalizingPreparation(true)
    setError('')
    try {
      const result = await finalizeAssessmentSessionPreparation(sessionId)
      const current = result?.sessions?.[0]
      if (current?.status === 'failed') {
        setError(current.errors?.join('; ') || 'Không chốt được phiên thi')
        return
      }
      setShowFinalizationModal(false)
      await Promise.all([loadSession(), loadForms(), loadCandidates({ page: 1 })])
      setFinalizationCheck(null)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không chốt được phiên thi')
    } finally {
      setFinalizingPreparation(false)
    }
  }

  async function handleCheckOpenExam() {
    if (!sessionId) return
    setCheckingOpen(true)
    setError('')
    try {
      const result = await openExamPrecheck(sessionId)
      setOpenPrecheck(result?.sessions?.[0] || result || null)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không kiểm tra được điều kiện mở thi')
    } finally {
      setCheckingOpen(false)
    }
  }

  async function handleOpenExam() {
    if (!sessionId) return
    setChangingOpenStatus(true)
    setError('')
    setSuccessNotice('')
    try {
      const result = await openAssessmentSessionExam(sessionId)
      const failedSession = (result?.sessions || []).find((item) => item.status === 'failed')
      if (failedSession) {
        throw new Error((failedSession.errors || ['Không thể mở thi'])[0])
      }
      const reloaded = await loadSession()
      if (String(reloaded?.settings?.examAccessStatus || '').toLowerCase() !== 'open') {
        throw new Error('Backend chưa xác nhận trạng thái mở thi')
      }
      setOpenPrecheck(null)
      setSuccessNotice('Đã mở thi chính thức.')
      return true
    } catch (err) {
      setError(err?.response?.data?.error?.message || err?.message || 'Không mở được thi')
      return false
    } finally {
      setChangingOpenStatus(false)
    }
  }

  async function handleCloseExam() {
    if (!sessionId) return
    if (!window.confirm('Đóng tiếp nhận lượt thi mới? Các bài đang làm vẫn giữ nguyên theo deadline hiện có.')) return
    setChangingOpenStatus(true)
    setError('')
    try {
      await closeAssessmentSessionExam(sessionId)
      await loadSession()
      setOpenPrecheck(null)
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không đóng được thi')
    } finally {
      setChangingOpenStatus(false)
    }
  }

  async function handleOpenApplyFormsModal() {
    if (!sessionId || !row?.campaign) {
      setError('Phiên thi chưa có đợt thi để lọc phiên đích.')
      return
    }
    setShowApplyFormsModal(true)
    setApplyFormsModalKey((current) => current + 1)
    setApplyFormsPreview(null)
    setApplyFormsConfirmResult(null)
    setLoadingApplyTargets(true)
    try {
      const campaignRef = getEntityId(row.campaign)
      const result = await listAssessmentSessions({ campaign: campaignRef, pageSize: 500 })
      const sessions = normalizeRows(result)
      setApplyTargetSessions(sessions)
    } catch (err) {
      setApplyTargetSessions([])
      setError(err?.response?.data?.error?.message || 'Không tải được danh sách phiên đích')
    } finally {
      setLoadingApplyTargets(false)
    }
  }

  async function handlePreviewApplyForms(targetSessionIds = []) {
    if (!sessionId) return
    setPreviewingApplyForms(true)
    setError('')
    setApplyFormsConfirmResult(null)
    try {
      const result = await previewApplySessionExamForms(sessionId, { targetSessionIds })
      setApplyFormsPreview(result || null)
    } catch (err) {
      setApplyFormsPreview(null)
      setError(err?.response?.data?.error?.message || 'Không preview được áp dụng bộ đề')
    } finally {
      setPreviewingApplyForms(false)
    }
  }

  async function handleConfirmApplyForms(payload = {}) {
    if (!sessionId) return
    setConfirmingApplyForms(true)
    setError('')
    try {
      const result = await confirmApplySessionExamForms(sessionId, payload)
      setApplyFormsConfirmResult(result || null)
      await loadForms()
    } catch (err) {
      setApplyFormsConfirmResult(null)
      setError(err?.response?.data?.error?.message || 'Không thể áp dụng bộ đề')
    } finally {
      setConfirmingApplyForms(false)
    }
  }

  async function handleCandidateImported() {
    setShowCandidateImportModal(false)
    await loadCandidates({ page: 1 })
  }

  async function handleAddCandidateManual() {
    if (!sessionId || savingCandidate) return
    if (!manualCandidateLookup?.learner?.code) {
      setError('Vui lòng tra cứu Learner trước khi ghi danh.')
      return
    }
    if (manualCandidateLookup?.alreadyEnrolled) {
      setError('Learner đã được ghi danh trong phiên thi.')
      return
    }
    setSavingCandidate(true)
    setError('')
    try {
      await addSessionCandidateManual(sessionId, {
        studentCode: manualCandidateLookup.learner.code,
      })
      setShowCandidateManualModal(false)
      setManualCandidateForm({ studentCode: '' })
      setManualCandidateLookup(null)
      await loadCandidates({ page: 1 })
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thể thêm thí sinh')
    } finally {
      setSavingCandidate(false)
    }
  }

  async function handleLookupManualCandidate() {
    if (!sessionId || lookupCandidateLoading) return
    const studentCode = String(manualCandidateForm.studentCode || '').trim()
    if (!studentCode) {
      setError('Vui lòng nhập mã sinh viên để tra cứu Learner.')
      return
    }
    setLookupCandidateLoading(true)
    setError('')
    try {
      const result = await lookupSessionCandidateLearner(sessionId, studentCode)
      setManualCandidateLookup(result || null)
    } catch (err) {
      setManualCandidateLookup(null)
      setError(err?.response?.data?.error?.message || 'Không tra cứu được Learner')
    } finally {
      setLookupCandidateLoading(false)
    }
  }

  async function handleRemoveCandidate(candidateId) {
    if (!sessionId || !candidateId) return
    if (!window.confirm('Gỡ thí sinh khỏi phiên thi?')) return
    setError('')
    try {
      await removeSessionCandidate(sessionId, candidateId)
      await loadCandidates({ page: candidatePagination.page })
    } catch (err) {
      setError(err?.response?.data?.error?.message || 'Không thể gỡ thí sinh')
    }
  }

  const returnTo = location.state?.returnTo || '/exam-campaigns'
  const returnTab = location.state?.returnTab || 'overview'

  if (loading) return <div>Đang tải...</div>
  if (!row) return <CAlert color='info'>Không tìm thấy phiên thi</CAlert>

  return (
    <CRow className='g-4'>
      <CCol xs={12}>
        <CCard>
          <CCardHeader className='d-flex justify-content-between align-items-center flex-wrap gap-2'>
            <span>Chi tiết phiên thi: {row.code}</span>
            <div className='d-flex gap-2'>
              <CButton color='secondary' variant='outline' onClick={() => navigate(returnTo, { state: { activeTab: returnTab } })}>Quay lại đợt thi</CButton>
            </div>
          </CCardHeader>
          <CCardBody>
            {error ? <CAlert color='danger'>{error}</CAlert> : null}
            {successNotice ? <CAlert color='success'>{successNotice}</CAlert> : null}

            <div className='d-flex align-items-center gap-2 mb-3 flex-wrap'>
              <h4 className='mb-0'>{row.name}</h4>
              <CBadge color={row.status === 'ready' ? 'success' : row.status === 'draft' ? 'secondary' : 'warning'}>{formatStatusLabel(row.status)}</CBadge>
              {String(row?.settings?.examMode || '').toLowerCase() === 'official' ? (
                <CBadge color={row?.settings?.examAccessStatus === 'open' ? 'success' : row?.settings?.examAccessStatus === 'closed' ? 'dark' : 'secondary'}>
                  {row?.settings?.examAccessStatus === 'open' ? 'Đã mở thi' : row?.settings?.examAccessStatus === 'closed' ? 'Đã đóng thi' : 'Chưa mở thi'}
                </CBadge>
              ) : null}
              {row.status === 'draft' ? (
                <CButton size='sm' color='success' onClick={handleOpenFinalizationModal} disabled={checkingFinalization}>
                  {checkingFinalization ? 'Đang kiểm tra...' : 'Kiểm tra và chốt phiên'}
                </CButton>
              ) : null}
              {String(row?.settings?.examMode || '').toLowerCase() === 'official' ? (
                <CButton size='sm' color='secondary' variant='outline' onClick={handleCheckOpenExam} disabled={checkingOpen || changingOpenStatus}>
                  {checkingOpen ? 'Đang kiểm tra...' : 'Kiểm tra điều kiện mở thi'}
                </CButton>
              ) : null}
              {String(row?.settings?.examMode || '').toLowerCase() === 'official'
                && row.status === 'ready'
                && row?.settings?.examAccessStatus !== 'open'
                && row?.settings?.examAccessStatus !== 'closed' ? (
                <CButton size='sm' color='success' onClick={async () => {
                  await handleCheckOpenExam()
                  setShowOpenConfirm(true)
                }} disabled={changingOpenStatus}>
                  {changingOpenStatus ? 'Đang mở...' : 'Mở thi'}
                </CButton>
              ) : null}
              {String(row?.settings?.examMode || '').toLowerCase() === 'official'
                && row?.settings?.examAccessStatus === 'open' ? (
                <CButton size='sm' color='danger' variant='outline' onClick={handleCloseExam} disabled={changingOpenStatus}>
                  {changingOpenStatus ? 'Đang đóng...' : 'Đóng tiếp nhận'}
                </CButton>
              ) : null}
            </div>

            <CNav variant='tabs' className='mb-3'>
              {[
                { key: 'overview', label: 'Tổng quan' },
                { key: 'exam-forms', label: 'Bộ đề thi' },
                { key: 'students', label: 'Thí sinh' },
                { key: 'monitoring', label: 'Theo dõi thi' },
                { key: 'results', label: 'Kết quả' },
                { key: 'logs', label: 'Nhật ký' },
              ].map((tab) => (
                <CNavItem key={tab.key}>
                  <CNavLink active={activeTab === tab.key} onClick={() => setActiveTab(tab.key)}>
                    {tab.label}
                  </CNavLink>
                </CNavItem>
              ))}
            </CNav>

            <CTabContent>
              <CTabPane visible={activeTab === 'overview'}>
                <CRow className='g-3'>
                  <CCol md={6}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Mã phiên</div>
                      <div className='fw-semibold'>{row.code || '—'}</div>
                    </div>
                  </CCol>
                  <CCol md={6}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Tên phiên</div>
                      <div className='fw-semibold'>{row.name || '—'}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Đợt thi</div>
                      <div>{formatRelationLabel(row.campaign)}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Ca thi</div>
                      <div>{formatRelationLabel(row.slot)}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Môn thi</div>
                      <div>{formatRelationLabel(row.subject)}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Thời gian</div>
                      <div>{row.startAt ? new Date(row.startAt).toLocaleString('vi-VN') : '—'} → {row.endAt ? new Date(row.endAt).toLocaleString('vi-VN') : '—'}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Thời lượng</div>
                      <div>{row.durationMinutes || 0} phút</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Trạng thái</div>
                      <div>{formatStatusLabel(row.status)}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Địa điểm</div>
                      <div>{row.examLocation || 'Chưa phân công'}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Phòng</div>
                      <div>{row.roomName || row.roomCode || 'Chưa phân công'}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Sức chứa</div>
                      <div>{row.roomCapacity ? `${row.roomCapacity} thí sinh` : '—'}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Số đề trong bộ đề</div>
                      <div>{sessionFormCount}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Tổng câu hỏi</div>
                      <div>{totalQuestions}</div>
                    </div>
                  </CCol>
                  <CCol md={4}>
                    <div className='border rounded p-3 h-100'>
                      <div className='text-body-secondary small'>Tổng điểm</div>
                      <div>{totalPoints}</div>
                    </div>
                  </CCol>
                </CRow>
              </CTabPane>

              <CTabPane visible={activeTab === 'exam-forms'}>
                <div className='d-flex gap-2 flex-wrap mb-3'>
                  <CButton color='primary' onClick={handleOpenExamFormModal} disabled={!row?.subject || loadingForms}>Thêm đề thi</CButton>
                  <CButton color='info' variant='outline' onClick={handleOpenApplyFormsModal} disabled={loadingForms || examForms.length === 0}>Áp dụng cho phiên khác</CButton>
                  <CButton color='secondary' variant='outline' onClick={handleCheckExamForms} disabled={checkingForms || loadingForms}>Kiểm tra bộ đề</CButton>
                  <CButton color='success' onClick={handleFinalizeExamForms} disabled={row?.status !== 'draft' || checkingForms || finalizingForms || examForms.length === 0}>Chốt bộ đề</CButton>
                </div>

                {validationReport ? (
                  <div className='mb-3'>
                    {validationReport.errors?.length ? (
                      <CAlert color='danger'>
                        <div className='fw-semibold mb-2'>Lỗi bắt buộc</div>
                        <ul className='mb-0'>
                          {validationReport.errors.map((msg, index) => <li key={`${msg}-${index}`}>{msg}</li>)}
                        </ul>
                      </CAlert>
                    ) : null}
                    {validationReport.warnings?.length ? (
                      <CAlert color='warning'>
                        <div className='fw-semibold mb-2'>Cảnh báo</div>
                        <ul className='mb-0'>
                          {validationReport.warnings.map((msg, index) => <li key={`${msg}-${index}`}>{msg}</li>)}
                        </ul>
                      </CAlert>
                    ) : null}
                    {!validationReport.errors?.length && !validationReport.warnings?.length ? (
                      <CAlert color='success'>Bộ đề hợp lệ.</CAlert>
                    ) : null}
                  </div>
                ) : null}

                {loadingForms ? <div>Đang tải bộ đề...</div> : null}

                {!loadingForms && examForms.length === 0 ? (
                  <CAlert color='info'>Phiên này chưa có đề thi nào trong bộ đề.</CAlert>
                ) : null}

                {!loadingForms && examForms.length > 0 ? (
                  <CTable responsive hover>
                    <CTableHead>
                      <CTableRow>
                        <CTableHeaderCell>Mã đề</CTableHeaderCell>
                        <CTableHeaderCell>Tên đề</CTableHeaderCell>
                        <CTableHeaderCell>Version</CTableHeaderCell>
                        <CTableHeaderCell>Số câu</CTableHeaderCell>
                        <CTableHeaderCell>Tổng điểm</CTableHeaderCell>
                        <CTableHeaderCell>Thời lượng</CTableHeaderCell>
                        <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                        <CTableHeaderCell>Thao tác</CTableHeaderCell>
                      </CTableRow>
                    </CTableHead>
                    <CTableBody>
                      {examForms.map((item) => {
                        const version = item.assessmentVersion || {}
                        const assessment = item.assessment || {}
                        const formStatus = item.status || 'draft'
                        return (
                          <CTableRow key={item.id || item.documentId}>
                            <CTableDataCell>{version.code || assessment.code || '—'}</CTableDataCell>
                            <CTableDataCell>{version.title || assessment.name || '—'}</CTableDataCell>
                            <CTableDataCell>{version.title || version.code || '—'}</CTableDataCell>
                            <CTableDataCell>{version.questionCount || version.questionsCount || 0}</CTableDataCell>
                            <CTableDataCell>{version.totalPoints || version.points || 0}</CTableDataCell>
                            <CTableDataCell>{version.durationMinutes || 0} phút</CTableDataCell>
                            <CTableDataCell><CBadge color={formStatus === 'locked' ? 'success' : 'secondary'}>{formStatus === 'locked' ? 'Đã chốt' : 'Nháp'}</CBadge></CTableDataCell>
                            <CTableDataCell>
                              <div className='d-flex gap-2'>
                                <CButton size='sm' variant='outline' color='secondary' onClick={() => setHistoryCandidate(item)}>Xem lịch sử</CButton>
                                <CButton size='sm' color='info' variant='outline' onClick={() => handleCheckExamFormQuality(item.id || item.documentId)}>Kiểm tra đề</CButton>
                                {row.status === 'draft' ? (
                                  <CButton size='sm' color='danger' variant='outline' onClick={() => handleRemoveExamForm(item.id || item.documentId)}>Gỡ</CButton>
                                ) : (
                                  <span className='text-body-secondary'>Khóa</span>
                                )}
                              </div>
                            </CTableDataCell>
                          </CTableRow>
                        )
                      })}
                    </CTableBody>
                  </CTable>
                ) : null}
              </CTabPane>

              <CTabPane visible={activeTab === 'students'}>
                <div className='d-flex gap-2 flex-wrap mb-3'>
                  <CButton color='primary' onClick={() => setShowCandidateImportModal(true)} disabled={row?.status !== 'draft' && row?.status !== 'ready'}>Import từ Excel</CButton>
                  <CButton color='secondary' variant='outline' onClick={() => {
                    setManualCandidateForm({ studentCode: '' })
                    setManualCandidateLookup(null)
                    setShowCandidateManualModal(true)
                  }} disabled={row?.status !== 'draft' && row?.status !== 'ready'}>Thêm thủ công</CButton>
                </div>

                <CCard className='mb-3'>
                  <CCardBody>
                    <CRow className='g-3 align-items-end'>
                      <CCol md={4}>
                        <CFormLabel>Tìm kiếm</CFormLabel>
                        <CFormInput
                          value={candidateFilter}
                          onChange={(event) => setCandidateFilter(event.target.value)}
                          placeholder='Mã học viên, họ tên...'
                        />
                      </CCol>
                      <CCol md={2}>
                        <CFormLabel>Trang</CFormLabel>
                        <CFormSelect
                          value={candidatePagination.pageSize}
                          onChange={(event) => loadCandidates({ page: 1, pageSize: Number(event.target.value || 20) })}
                        >
                          {[10, 20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                        </CFormSelect>
                      </CCol>
                      <CCol md={6}>
                        <div className='d-flex gap-2 flex-wrap'>
                          <CButton color='primary' onClick={() => loadCandidates({ page: 1 })}>Tìm</CButton>
                          <CButton color='secondary' variant='outline' onClick={() => {
                            setCandidateFilter('')
                            loadCandidates({ page: 1, keyword: '' })
                          }}>Xóa lọc</CButton>
                        </div>
                      </CCol>
                    </CRow>
                  </CCardBody>
                </CCard>

                {loadingCandidates ? <div>Đang tải thí sinh...</div> : null}

                {!loadingCandidates && candidateRows.length === 0 ? (
                  <CAlert color='info'>Phiên thi chưa có thí sinh.</CAlert>
                ) : null}

                {!loadingCandidates && candidateRows.length > 0 ? (
                  <>
                    <CTable responsive hover>
                      <CTableHead>
                        <CTableRow>
                          <CTableHeaderCell>STT</CTableHeaderCell>
                          <CTableHeaderCell>Mã phiên</CTableHeaderCell>
                          <CTableHeaderCell>Mã học viên</CTableHeaderCell>
                          <CTableHeaderCell>Họ tên</CTableHeaderCell>
                          <CTableHeaderCell>Ngày sinh</CTableHeaderCell>
                          <CTableHeaderCell>Trạng thái ghi danh</CTableHeaderCell>
                          <CTableHeaderCell>Nguồn</CTableHeaderCell>
                          <CTableHeaderCell>Thời điểm thêm</CTableHeaderCell>
                          <CTableHeaderCell>Thao tác</CTableHeaderCell>
                        </CTableRow>
                      </CTableHead>
                      <CTableBody>
                        {candidateRows.map((candidate, index) => (
                          <CTableRow key={candidate.id || candidate.documentId}>
                            <CTableDataCell>{(candidatePagination.page - 1) * candidatePagination.pageSize + index + 1}</CTableDataCell>
                            <CTableDataCell>{candidate.sessionCode || row?.code || '—'}</CTableDataCell>
                            <CTableDataCell>{candidate.studentCode || '—'}</CTableDataCell>
                            <CTableDataCell>{candidate.fullName || '—'}</CTableDataCell>
                            <CTableDataCell>{candidate.dateOfBirth || '—'}</CTableDataCell>
                            <CTableDataCell>{candidate.enrollmentStatus === 'enrolled' ? 'Đã ghi danh' : (candidate.enrollmentStatus || '—')}</CTableDataCell>
                            <CTableDataCell>{candidate.source === 'excel_import' ? 'Excel' : 'Thủ công'}</CTableDataCell>
                            <CTableDataCell>{candidate.enrolledAt ? new Date(candidate.enrolledAt).toLocaleString('vi-VN') : '—'}</CTableDataCell>
                            <CTableDataCell>
                              {(row?.status === 'draft' || row?.status === 'ready')
                                ? <CButton size='sm' color='danger' variant='outline' onClick={() => handleRemoveCandidate(candidate.id || candidate.documentId)}>Gỡ</CButton>
                                : <span className='text-body-secondary'>Khóa</span>}
                            </CTableDataCell>
                          </CTableRow>
                        ))}
                      </CTableBody>
                    </CTable>

                    <div className='d-flex align-items-center justify-content-between flex-wrap gap-2'>
                      <div className='small text-body-secondary'>Tổng: {candidatePagination.total || 0}</div>
                      <div className='d-flex gap-2'>
                        <CButton
                          size='sm'
                          color='secondary'
                          variant='outline'
                          disabled={candidatePagination.page <= 1}
                          onClick={() => loadCandidates({ page: candidatePagination.page - 1 })}
                        >
                          Trước
                        </CButton>
                        <span className='align-self-center small'>Trang {candidatePagination.page}/{candidatePagination.pageCount}</span>
                        <CButton
                          size='sm'
                          color='secondary'
                          variant='outline'
                          disabled={candidatePagination.page >= candidatePagination.pageCount}
                          onClick={() => loadCandidates({ page: candidatePagination.page + 1 })}
                        >
                          Sau
                        </CButton>
                      </div>
                    </div>
                  </>
                ) : null}
              </CTabPane>

              <CTabPane visible={activeTab === 'monitoring'}>
                {loadingMonitoring ? <CAlert color='secondary'>Đang tải dữ liệu theo dõi...</CAlert> : null}
                {!loadingMonitoring && monitoring ? (
                  <>
                    <CRow className='g-2 mb-3'>
                      {[
                        ['Tổng Candidate', monitoring.counts?.totalCandidates || 0],
                        ['Chưa bắt đầu', monitoring.counts?.notStarted || 0],
                        ['Đang làm bài', monitoring.counts?.inProgress || 0],
                        ['Đã nộp', monitoring.counts?.submitted || 0],
                        ['Hết giờ', monitoring.counts?.expired || 0],
                        ['Đã cấp lượt mới', monitoring.counts?.retryGranted || 0],
                        ['Cần xử lý', monitoring.counts?.needsAction || 0],
                      ].map(([label, value]) => (
                        <CCol md={2} key={label}>
                          <div className='border rounded p-3 h-100'>
                            <div className='small text-body-secondary'>{label}</div>
                            <div className='fs-5 fw-semibold'>{value}</div>
                          </div>
                        </CCol>
                      ))}
                    </CRow>
                    <CTable responsive hover>
                      <CTableHead>
                        <CTableRow>
                          <CTableHeaderCell>Mã học viên</CTableHeaderCell>
                          <CTableHeaderCell>Họ tên</CTableHeaderCell>
                          <CTableHeaderCell>Tham gia</CTableHeaderCell>
                          <CTableHeaderCell>Số Attempt</CTableHeaderCell>
                          <CTableHeaderCell>Bắt đầu</CTableHeaderCell>
                          <CTableHeaderCell>Deadline</CTableHeaderCell>
                          <CTableHeaderCell>Đã trả lời</CTableHeaderCell>
                          <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                          <CTableHeaderCell>Thao tác</CTableHeaderCell>
                        </CTableRow>
                      </CTableHead>
                      <CTableBody>
                        {(monitoring.rows || []).map((item) => (
                          <CTableRow key={item.candidateId}>
                            <CTableDataCell>{item.studentCode || '—'}</CTableDataCell>
                            <CTableDataCell>{item.fullName || '—'}</CTableDataCell>
                            <CTableDataCell>{item.enrollmentStatus === 'enrolled' ? 'Đã ghi danh' : item.enrollmentStatus}</CTableDataCell>
                            <CTableDataCell>{item.attemptCount}</CTableDataCell>
                            <CTableDataCell>{item.startedAt ? new Date(item.startedAt).toLocaleString('vi-VN') : '—'}</CTableDataCell>
                            <CTableDataCell>{item.deadlineAt ? new Date(item.deadlineAt).toLocaleString('vi-VN') : '—'}</CTableDataCell>
                            <CTableDataCell>{item.answerCount}{item.totalQuestions ? `/${item.totalQuestions}` : ''}</CTableDataCell>
                            <CTableDataCell>
                              <CBadge color={
                                item.displayStatus === 'submitted' ? 'success'
                                  : item.displayStatus === 'expired' ? 'warning'
                                    : item.displayStatus === 'retry_granted' ? 'info'
                                    : item.displayStatus === 'in_progress' ? 'primary'
                                      : 'secondary'
                              }>
                                {item.displayStatus === 'submitted' ? 'Đã nộp'
                                  : item.displayStatus === 'expired' ? 'Hết thời gian'
                                    : item.displayStatus === 'retry_granted' ? 'Đã cấp lượt mới'
                                    : item.displayStatus === 'in_progress' ? 'Đang làm bài'
                                      : item.displayStatus === 'cancelled' ? 'Đã hủy'
                                        : 'Chưa bắt đầu'}
                              </CBadge>
                              {item.retryGrant?.status === 'pending' ? (
                                <CBadge color='info' className='ms-2'>Chờ thí sinh sử dụng</CBadge>
                              ) : null}
                            </CTableDataCell>
                            <CTableDataCell>
                              <div className='d-flex gap-2'>
                                {item.needsAction ? (
                                  <CButton size='sm' color='warning' variant='outline' onClick={() => {
                                    setRetryCandidate(item)
                                    setRetryReasonCode('technical_issue')
                                    setRetryReasonNote('')
                                  }}>Cho phép lượt thi mới</CButton>
                                ) : null}
                                {!item.needsAction && item.retryGrant?.status === 'pending' ? (
                                  <span className='small text-body-secondary'>Đã cấp, chờ vào thi</span>
                                ) : null}
                              </div>
                            </CTableDataCell>
                          </CTableRow>
                        ))}
                      </CTableBody>
                    </CTable>
                  </>
                ) : null}
              </CTabPane>

              <CTabPane visible={activeTab === 'results'}>
                <div className='d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3'>
                  <div className='small text-body-secondary'>
                    {resultsReport?.publicationStatus === 'published'
                      ? `Đã công bố${resultsReport?.publishedAt ? ` lúc ${new Date(resultsReport.publishedAt).toLocaleString('vi-VN')}` : ''}`
                      : 'Chưa công bố cho thí sinh'}
                  </div>
                  <div className='d-flex gap-2'>
                    <CButton size='sm' color='secondary' variant='outline' onClick={loadResults} disabled={loadingResults || publishingResults}>
                      {loadingResults ? 'Đang tải...' : 'Làm mới'}
                    </CButton>
                    <CButton size='sm' color='dark' variant='outline' onClick={() => handleOpenRescorePreview()} disabled={loadingRescorePreview || loadingResults || publishingResults}>
                      {loadingRescorePreview ? 'Đang kiểm tra...' : 'Kiểm tra sai lệch điểm'}
                    </CButton>
                    <CButton size='sm' color='info' variant='outline' onClick={handleCheckResultProcessing} disabled={checkingResultProcessing || loadingResults || publishingResults}>
                      {checkingResultProcessing ? 'Đang kiểm tra...' : 'Kiểm tra xử lý kết quả'}
                    </CButton>
                    {resultsReport?.publicationStatus !== 'published' ? (
                      <CButton size='sm' color='success' onClick={handlePublishResults} disabled={loadingResults || publishingResults}>
                        {publishingResults ? 'Đang công bố...' : 'Công bố kết quả'}
                      </CButton>
                    ) : null}
                  </div>
                </div>
                {!resultsReport && loadingResults ? <div>Đang tải kết quả...</div> : null}
                {resultsReport ? (
                  <>
                    <CRow className='g-3 mb-3'>
                      <CCol md={2}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Tổng thí sinh</div><div className='fw-semibold'>{resultsReport?.totals?.totalCandidates || 0}</div></div></CCol>
                      <CCol md={2}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Đang làm</div><div className='fw-semibold'>{resultsReport?.totals?.inProgress || 0}</div></div></CCol>
                      <CCol md={2}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Đang xử lý</div><div className='fw-semibold'>{resultsReport?.totals?.scoring || 0}</div></div></CCol>
                      <CCol md={2}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Chờ chấm tay</div><div className='fw-semibold'>{resultsReport?.totals?.manualPending || 0}</div></div></CCol>
                      <CCol md={2}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Chờ xác nhận</div><div className='fw-semibold'>{resultsReport?.totals?.confirmationPending || 0}</div></div></CCol>
                      <CCol md={2}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Đã hoàn tất</div><div className='fw-semibold'>{(resultsReport?.totals?.provisionalReady || 0) + (resultsReport?.totals?.confirmed || 0)}</div></div></CCol>
                    </CRow>
                    <CTable responsive hover>
                      <CTableHead>
                        <CTableRow>
                          <CTableHeaderCell>Mã SV</CTableHeaderCell>
                          <CTableHeaderCell>Họ tên</CTableHeaderCell>
                          <CTableHeaderCell>Attempt</CTableHeaderCell>
                          <CTableHeaderCell>Trạng thái xử lý</CTableHeaderCell>
                          <CTableHeaderCell>Điểm</CTableHeaderCell>
                          <CTableHeaderCell>Mức</CTableHeaderCell>
                          <CTableHeaderCell>Thao tác</CTableHeaderCell>
                        </CTableRow>
                      </CTableHead>
                      <CTableBody>
                        {(resultsReport.rows || []).map((item) => (
                          <CTableRow key={item.candidateId}>
                            <CTableDataCell>{item.studentCode || '—'}</CTableDataCell>
                            <CTableDataCell>{item.fullName || '—'}</CTableDataCell>
                            <CTableDataCell>{item.currentResultAttempt?.documentId || item.currentResultAttempt?.id || item.latestAttempt?.documentId || item.latestAttempt?.id || '—'}</CTableDataCell>
                            <CTableDataCell>
                              <CBadge color={
                                item.workflowState === 'confirmed' || item.workflowState === 'provisional_ready' ? 'success'
                                  : item.workflowState === 'manual_scoring_pending' || item.workflowState === 'speaking_pending' || item.workflowState === 'speaking_in_review' || item.workflowState === 'confirmation_pending' ? 'warning'
                                    : item.workflowState === 'result_selection_ambiguous' ? 'danger'
                                    : item.workflowState === 'scoring' ? 'info'
                                      : 'secondary'
                              }>
                                {item.workflowState === 'not_started' ? 'Chưa bắt đầu'
                                  : item.workflowState === 'in_progress' ? 'Đang làm bài'
                                    : item.workflowState === 'submitted' ? 'Đã nộp'
                                      : item.workflowState === 'scoring' ? 'Đang xử lý'
                                        : item.workflowState === 'manual_scoring_pending' ? 'Chờ chấm tay'
                                          : item.workflowState === 'speaking_pending' ? 'Chờ Speaking'
                                            : item.workflowState === 'speaking_in_review' ? 'Speaking đang chấm'
                                              : item.workflowState === 'confirmation_pending' ? 'Chờ xác nhận'
                                                : item.workflowState === 'confirmed' ? 'Đã xác nhận'
                                                  : item.workflowState === 'provisional_ready' ? 'Sẵn sàng công bố'
                                                    : item.workflowState === 'result_selection_ambiguous' ? 'Cần xử lý thứ tự Attempt'
                                                    : item.workflowState}
                              </CBadge>
                            </CTableDataCell>
                            <CTableDataCell>{item.result?.rawScore !== null && item.result?.rawScore !== undefined ? `${item.result.rawScore}/${item.result.maxScore ?? '—'}` : '—'}</CTableDataCell>
                            <CTableDataCell>{item.result?.confirmedLevel || item.result?.provisionalLevel || '—'}</CTableDataCell>
                            <CTableDataCell>
                              <div className='d-flex gap-2'>
                                <CButton
                                  size='sm'
                                  color='info'
                                  variant='outline'
                                  disabled={loadingAttemptReview || !(item?.currentResultAttempt?.id || item?.latestAttempt?.id)}
                                  onClick={() => handleOpenAttemptReview(item?.currentResultAttempt?.documentId || item?.currentResultAttempt?.id || item?.latestAttempt?.documentId || item?.latestAttempt?.id)}
                                >
                                  {loadingAttemptReview ? 'Đang tải...' : 'Xem bài làm'}
                                </CButton>
                                <CButton
                                  size='sm'
                                  color='secondary'
                                  variant='outline'
                                  disabled={loadingRescorePreview || !(item?.currentResultAttempt?.id || item?.latestAttempt?.id) || !item?.result?.id}
                                  onClick={() => handleOpenRescorePreview([item?.currentResultAttempt?.id || item?.latestAttempt?.id])}
                                >
                                  {loadingRescorePreview ? 'Đang kiểm tra...' : 'Kiểm tra điểm'}
                                </CButton>
                              </div>
                            </CTableDataCell>
                          </CTableRow>
                        ))}
                      </CTableBody>
                    </CTable>
                  </>
                ) : null}
              </CTabPane>

              <CTabPane visible={activeTab === 'logs'}>
                <CAlert color='secondary'>Nhật ký vận hành sẽ được triển khai ở bước sau.</CAlert>
              </CTabPane>
            </CTabContent>
          </CCardBody>
        </CCard>
      </CCol>

      <ExamQualityModal
        visible={showQualityModal}
        report={qualityReport}
        loading={qualityLoading}
        onClose={() => setShowQualityModal(false)}
        onEditQuestion={() => setError('Chức năng sửa câu hỏi đã có tại Assessment Detail/Question Bank.')}
      />

      <SessionExamFormModal
        visible={showExamFormModal}
        session={row}
        assessments={assessments}
        versions={versions}
        usedVersionDocumentIds={usedVersionDocumentIds}
        saving={savingForm}
        onClose={() => setShowExamFormModal(false)}
        onSubmit={handleAddExamForm}
      />

      <ApplySessionExamFormsModal
        key={`apply-forms-${applyFormsModalKey}-${applyFormsPreview?.previewToken || 'none'}`}
        visible={showApplyFormsModal}
        sourceSession={row}
        sourceForms={applyFormsPreview?.source?.forms || examForms.map((item) => ({
          id: item.id || item.documentId,
          assessmentVersionId: item?.assessmentVersion?.id,
          code: item?.assessmentVersion?.code || item?.assessment?.code || '',
          title: item?.assessmentVersion?.title || item?.assessment?.name || '',
          questionCount: item?.assessmentVersion?.questionCount || item?.assessmentVersion?.questionsCount || 0,
          totalPoints: item?.assessmentVersion?.totalPoints || item?.assessmentVersion?.points || 0,
        }))}
        targetSessions={applyTargetSessions}
        previewData={applyFormsPreview}
        confirmData={applyFormsConfirmResult}
        loadingTargets={loadingApplyTargets}
        previewing={previewingApplyForms}
        confirming={confirmingApplyForms}
        onClose={() => {
          if (previewingApplyForms || confirmingApplyForms) return
          setShowApplyFormsModal(false)
        }}
        onPreview={handlePreviewApplyForms}
        onConfirm={handleConfirmApplyForms}
      />

      <CModal visible={showProcessingModal} onClose={() => !checkingResultProcessing && !regradingPendingResults && setShowProcessingModal(false)} size='xl' alignment='center'>
        <CModalHeader><CModalTitle>Kiểm tra xử lý kết quả</CModalTitle></CModalHeader>
        <CModalBody>
          {!processingReport ? <div>Đang tải...</div> : (
            <>
              <div className='mb-2 small text-body-secondary'>
                Tổng lỗi: {processingReport?.totals?.issues || 0} • Có thể chấm bù: {processingReport?.totals?.regradeEligible || 0}
              </div>
              {!(processingReport?.issues || []).length ? (
                <CAlert color='success' className='mb-0'>Không phát hiện attempt kẹt xử lý.</CAlert>
              ) : (
                <CTable responsive hover>
                  <CTableHead>
                    <CTableRow>
                      <CTableHeaderCell style={{ width: 48 }}>
                        <CFormCheck
                          checked={(processingReport?.issues || []).filter((item) => item.canRegrade).length > 0
                            && (processingReport?.issues || []).filter((item) => item.canRegrade).every((item) => selectedRegradeAttemptIds.includes(Number(item.attemptId)))}
                          onChange={(event) => {
                            const checked = event.target.checked
                            const eligible = (processingReport?.issues || []).filter((item) => item.canRegrade).map((item) => Number(item.attemptId))
                            setSelectedRegradeAttemptIds(checked ? eligible : [])
                          }}
                        />
                      </CTableHeaderCell>
                      <CTableHeaderCell>Mã SV</CTableHeaderCell>
                      <CTableHeaderCell>Họ tên</CTableHeaderCell>
                      <CTableHeaderCell>Attempt</CTableHeaderCell>
                      <CTableHeaderCell>Workflow</CTableHeaderCell>
                      <CTableHeaderCell>Nguyên nhân</CTableHeaderCell>
                      <CTableHeaderCell>Số câu/đáp án</CTableHeaderCell>
                    </CTableRow>
                  </CTableHead>
                  <CTableBody>
                    {(processingReport?.issues || []).map((item) => (
                      <CTableRow key={`${item.attemptId}-${item.issueCode}`}>
                        <CTableDataCell>
                          <CFormCheck
                            disabled={!item.canRegrade}
                            checked={selectedRegradeAttemptIds.includes(Number(item.attemptId))}
                            onChange={(event) => {
                              const checked = event.target.checked
                              const id = Number(item.attemptId)
                              setSelectedRegradeAttemptIds((current) => checked
                                ? [...new Set([...current, id])]
                                : current.filter((value) => Number(value) !== id))
                            }}
                          />
                        </CTableDataCell>
                        <CTableDataCell>{item.studentCode || '—'}</CTableDataCell>
                        <CTableDataCell>{item.fullName || '—'}</CTableDataCell>
                        <CTableDataCell>{item.attemptDocumentId || item.attemptId}</CTableDataCell>
                        <CTableDataCell>{item.workflowState || '—'}</CTableDataCell>
                        <CTableDataCell>{item.issueMessage || item.issueCode || '—'}</CTableDataCell>
                        <CTableDataCell>{item.answerCount ?? '—'} / {item.snapshotQuestionCount ?? '—'}</CTableDataCell>
                      </CTableRow>
                    ))}
                  </CTableBody>
                </CTable>
              )}
              {regradeReport ? (
                <CAlert color={Number(regradeReport?.totals?.failed || 0) > 0 ? 'warning' : 'success'} className='mt-3 mb-0'>
                  Chấm bù: thành công {regradeReport?.totals?.success || 0}, lỗi {regradeReport?.totals?.failed || 0}, bỏ qua {regradeReport?.totals?.skipped || 0}.
                </CAlert>
              ) : null}
            </>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setShowProcessingModal(false)} disabled={regradingPendingResults}>Đóng</CButton>
          <CButton color='primary' onClick={handleRegradePendingResults} disabled={regradingPendingResults || !selectedRegradeAttemptIds.length}>
            {regradingPendingResults ? 'Đang chấm bù...' : `Chấm bù bài chưa có kết quả (${selectedRegradeAttemptIds.length})`}
          </CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showAttemptReviewModal} onClose={() => setShowAttemptReviewModal(false)} size='xl' alignment='center'>
        <CModalHeader><CModalTitle>Xem bài làm</CModalTitle></CModalHeader>
        <CModalBody style={{ maxHeight: '75vh', overflowY: 'auto' }}>
          {!attemptReview ? <div>Đang tải...</div> : (
            <div className='d-flex flex-column gap-3'>
              <div className='small text-body-secondary'>
                <div><strong>Thí sinh:</strong> {attemptReview?.candidate?.studentCode || '—'} - {attemptReview?.candidate?.fullName || '—'}</div>
                <div><strong>Phiên:</strong> {attemptReview?.session?.code || '—'}{attemptReview?.session?.name ? ` - ${attemptReview.session.name}` : ''}</div>
                <div><strong>Attempt:</strong> {attemptReview?.selectedAttempt?.documentId || attemptReview?.selectedAttempt?.id || '—'}</div>
              </div>

              <CRow className='g-2'>
                <CCol md={3}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Tổng câu</div><div className='fw-semibold'>{reviewItems.length}</div></div></CCol>
                <CCol md={3}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Đã trả lời</div><div className='fw-semibold'>{reviewItems.filter((item) => getReviewItemState(item) !== 'unanswered').length}</div></div></CCol>
                <CCol md={3}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Điểm</div><div className='fw-semibold'>{attemptReview?.review?.result?.rawScore ?? '—'} / {attemptReview?.review?.result?.maxScore ?? '—'}</div></div></CCol>
                <CCol md={3}><div className='border rounded p-2 h-100'><div className='small text-body-secondary'>Có vấn đề đối chiếu</div><div className='fw-semibold'>{reviewItems.filter((item) => getReviewItemState(item) === 'problem').length}</div></div></CCol>
              </CRow>

              <CRow className='g-2 align-items-end'>
                <CCol md={4}>
                  <CFormLabel>Lọc câu hỏi</CFormLabel>
                  <CFormSelect value={attemptReviewFilter} onChange={(event) => setAttemptReviewFilter(event.target.value)}>
                    <option value='all'>Tất cả</option>
                    <option value='correct'>Đúng</option>
                    <option value='wrong'>Sai</option>
                    <option value='unanswered'>Chưa trả lời</option>
                    <option value='problem'>Có vấn đề đối chiếu</option>
                  </CFormSelect>
                </CCol>
                <CCol md={4}>
                  <CFormLabel>Attempt khác của thí sinh</CFormLabel>
                  <CFormSelect
                    value={String(attemptReview?.selectedAttempt?.documentId || attemptReview?.selectedAttempt?.id || '')}
                    onChange={(event) => handleOpenAttemptReview(event.target.value)}
                    disabled={loadingAttemptReview || !(attemptReview?.attemptHistory || []).length}
                  >
                    {(attemptReview?.attemptHistory || []).map((attempt) => (
                      <option key={attempt.documentId || attempt.id} value={attempt.documentId || attempt.id}>
                        {(attempt.documentId || attempt.id)} • {attempt.status || '—'} • {attempt.answerCount}/{attempt.snapshotQuestionCount || 0}
                      </option>
                    ))}
                  </CFormSelect>
                </CCol>
                <CCol md={4}>
                  <CFormLabel>Đi tới câu</CFormLabel>
                  <CFormSelect
                    onChange={(event) => {
                      const id = String(event.target.value || '').trim()
                      if (!id) return
                      const element = document.getElementById(id)
                      if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                    defaultValue=''
                  >
                    <option value=''>Chọn câu để cuộn nhanh</option>
                    {filteredReviewItems.map((item) => (
                      <option key={`jump-${item.assessmentQuestionId || item.order}`} value={`review-item-${item.assessmentQuestionId || item.order}`}>
                        {item.sectionCode || 'SEC'} - {item.questionCode || `Q${item.order}`}
                      </option>
                    ))}
                  </CFormSelect>
                </CCol>
              </CRow>

              {attemptReview?.review ? null : <CAlert color='warning' className='mb-0'>Attempt này chưa có kết quả chấm hiện hành để đối chiếu.</CAlert>}

              {filteredReviewItems.map((item) => {
                const state = getReviewItemState(item)
                return (
                  <CCard key={`review-${item.assessmentQuestionId || item.order}`} id={`review-item-${item.assessmentQuestionId || item.order}`} className='border'>
                    <CCardBody>
                      <div className='d-flex justify-content-between align-items-start gap-2'>
                        <div>
                          <div className='fw-semibold'>{item.questionCode || `Câu ${item.order || '—'}`} • {item.questionTitle || item.sectionTitle || 'Câu hỏi'}</div>
                          <div className='small text-body-secondary'>{item.sectionCode || ''} {item.sectionTitle ? `- ${item.sectionTitle}` : ''}</div>
                        </div>
                        <CBadge color={state === 'correct' ? 'success' : state === 'wrong' ? 'danger' : state === 'unanswered' ? 'secondary' : 'warning'}>
                          {state === 'correct' ? 'Đúng' : state === 'wrong' ? 'Sai' : state === 'unanswered' ? 'Chưa trả lời' : 'Có vấn đề đối chiếu'}
                        </CBadge>
                      </div>
                      {item.questionPrompt ? (
                        <StimulusContent
                          value={item.questionPrompt}
                          contentType={item.questionPromptType}
                          className='mt-2'
                        />
                      ) : null}
                      {(item.options || []).length ? (
                        <div className='mt-2 d-flex flex-column gap-2'>
                          {(item.options || []).map((option) => {
                            const optionId = String(option?.assessmentQuestionOptionId || option?.id || option?.documentId || '')
                            const selected = Array.isArray(item?.candidateAnswer?.selectedOptionIds) && item.candidateAnswer.selectedOptionIds.map(String).includes(optionId)
                            const correct = Array.isArray(item?.correctOptionIds) && item.correctOptionIds.map(String).includes(optionId)
                            return (
                              <div key={optionId || option?.label || option?.content} className='border rounded px-2 py-1'>
                                <span className='fw-semibold'>{option?.label || 'Option'}:</span> {option?.content || option?.text || option?.label}
                                {selected ? <CBadge color='primary' className='ms-2'>Thí sinh chọn</CBadge> : null}
                                {correct ? <CBadge color='success' className='ms-2'>Đáp án đúng</CBadge> : null}
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <div className='mt-2 small'>
                          <strong>Trả lời:</strong> {item?.answerText || '—'} {item?.correctAnswer ? `| Đáp án chuẩn: ${item.correctAnswer}` : ''}
                        </div>
                      )}
                      <div className='mt-2 small text-body-secondary'>
                        Điểm câu: {item?.awardedPoints ?? '—'} / {item?.maxPoints ?? '—'} • Trạng thái chấm: {item?.status || '—'}
                      </div>
                    </CCardBody>
                  </CCard>
                )
              })}
            </div>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setShowAttemptReviewModal(false)}>Đóng</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showRescoreModal} onClose={() => !loadingRescorePreview && !executingRescore && setShowRescoreModal(false)} size='xl' alignment='center'>
        <CModalHeader><CModalTitle>Kiểm tra và chấm lại</CModalTitle></CModalHeader>
        <CModalBody>
          {!rescorePreviewReport ? <div>Đang tải...</div> : (
            <>
              <div className='mb-2 small text-body-secondary'>
                Đã kiểm tra: {rescorePreviewReport?.totals?.checked || 0} • Sai lệch: {rescorePreviewReport?.totals?.differs || 0} • Có thể chấm lại: {rescorePreviewReport?.totals?.eligible || 0} • Bị chặn: {rescorePreviewReport?.totals?.blocked || 0}
              </div>
              <CTable responsive hover>
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell style={{ width: 48 }}>
                      <CFormCheck
                        checked={((rescorePreviewReport?.attempts || []).filter((item) => item.canRescore).length > 0)
                          && (rescorePreviewReport?.attempts || []).filter((item) => item.canRescore).every((item) => selectedRescoreAttemptIds.includes(Number(item.attemptId)))}
                        onChange={(event) => {
                          const checked = event.target.checked
                          const ids = (rescorePreviewReport?.attempts || []).filter((item) => item.canRescore).map((item) => Number(item.attemptId))
                          setSelectedRescoreAttemptIds(checked ? ids : [])
                        }}
                      />
                    </CTableHeaderCell>
                    <CTableHeaderCell>Thí sinh</CTableHeaderCell>
                    <CTableHeaderCell>Attempt</CTableHeaderCell>
                    <CTableHeaderCell>Điểm cũ</CTableHeaderCell>
                    <CTableHeaderCell>Điểm dự kiến</CTableHeaderCell>
                    <CTableHeaderCell>Chênh lệch</CTableHeaderCell>
                    <CTableHeaderCell>Số câu lệch</CTableHeaderCell>
                    <CTableHeaderCell>Trạng thái</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {(rescorePreviewReport?.attempts || []).map((item) => (
                    <CTableRow key={`rescore-preview-${item.attemptId}`}>
                      <CTableDataCell>
                        <CFormCheck
                          disabled={!item.canRescore}
                          checked={selectedRescoreAttemptIds.includes(Number(item.attemptId))}
                          onChange={(event) => {
                            const checked = event.target.checked
                            const id = Number(item.attemptId)
                            setSelectedRescoreAttemptIds((current) => checked
                              ? [...new Set([...current, id])]
                              : current.filter((value) => Number(value) !== id))
                          }}
                        />
                      </CTableDataCell>
                      <CTableDataCell>{item.studentCode || '—'}{item.fullName ? ` - ${item.fullName}` : ''}</CTableDataCell>
                      <CTableDataCell>{item.attemptDocumentId || item.attemptId}</CTableDataCell>
                      <CTableDataCell>{item.currentScore ?? '—'} / {item.currentMaxScore ?? '—'}</CTableDataCell>
                      <CTableDataCell>{item.previewScore ?? '—'} / {item.previewMaxScore ?? '—'}</CTableDataCell>
                      <CTableDataCell>{item.deltaScore ?? 0}</CTableDataCell>
                      <CTableDataCell>{item.changedQuestionCount ?? 0}</CTableDataCell>
                      <CTableDataCell>
                        {item.canRescore ? <CBadge color='success'>Có thể chấm lại</CBadge> : <CBadge color='secondary'>{item.blockedReason || 'Bị chặn'}</CBadge>}
                      </CTableDataCell>
                    </CTableRow>
                  ))}
                </CTableBody>
              </CTable>
              <div className='mt-3'>
                <CFormLabel htmlFor='rescore-reason'>Lý do chấm lại</CFormLabel>
                <CFormTextarea
                  id='rescore-reason'
                  rows={3}
                  value={rescoreReason}
                  onChange={(event) => setRescoreReason(event.target.value)}
                  disabled={executingRescore}
                />
              </div>
              {rescoreResultReport ? (
                <CAlert color={Number(rescoreResultReport?.totals?.failed || 0) > 0 ? 'warning' : 'success'} className='mt-3 mb-0'>
                  Chấm lại: thành công {rescoreResultReport?.totals?.success || 0}, bị chặn {rescoreResultReport?.totals?.blocked || 0}, lỗi {rescoreResultReport?.totals?.failed || 0}.
                </CAlert>
              ) : null}
            </>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setShowRescoreModal(false)} disabled={executingRescore}>Đóng</CButton>
          <CButton color='primary' onClick={handleExecuteRescore} disabled={executingRescore || !selectedRescoreAttemptIds.length}>
            {executingRescore ? 'Đang chấm lại...' : `Xác nhận chấm lại (${selectedRescoreAttemptIds.length})`}
          </CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={Boolean(historyCandidate)} onClose={() => setHistoryCandidate(null)} size='lg' alignment='center'>
        <CModalHeader><CModalTitle>Lịch sử Attempt</CModalTitle></CModalHeader>
        <CModalBody>
          {historyCandidate ? (
            <>
              <div><strong>Thí sinh:</strong> {historyCandidate.studentCode} - {historyCandidate.fullName}</div>
              <div><strong>Phiên:</strong> {row?.code}</div>
              <div><strong>Số Attempt:</strong> {historyCandidate.attemptCount}</div>
              {historyCandidate.latestAttempt ? (
                <div className='mt-2'>
                  <div><strong>Attempt gần nhất:</strong> {historyCandidate.latestAttempt.documentId || historyCandidate.latestAttempt.id}</div>
                  <div><strong>Trạng thái:</strong> {historyCandidate.displayStatus}</div>
                  <div><strong>Chế độ lưu:</strong> {historyCandidate.latestAttempt.examMode || 'Không có metadata cũ'}</div>
                </div>
              ) : <CAlert color='secondary' className='mt-2 mb-0'>Chưa có Attempt.</CAlert>}
            </>
          ) : null}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setHistoryCandidate(null)}>Đóng</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={Boolean(retryCandidate)} backdrop='static' onClose={() => !grantingRetry && setRetryCandidate(null)} size='lg' alignment='center'>
        <CModalHeader><CModalTitle>Xác nhận cấp lượt thi mới</CModalTitle></CModalHeader>
        <CModalBody>
          {retryCandidate ? (
            <div className='d-flex flex-column gap-2'>
              <div><strong>Thí sinh:</strong> {retryCandidate.studentCode} - {retryCandidate.fullName}</div>
              <div><strong>Phiên:</strong> {row?.code} - {row?.name}</div>
              <div><strong>Attempt hiện tại:</strong> {retryCandidate.latestAttempt?.documentId || retryCandidate.latestAttempt?.id || '—'}</div>
              <div><strong>Trạng thái Attempt:</strong> {retryCandidate.latestAttempt?.status || '—'}</div>
              <div><strong>Điểm gần nhất:</strong> {retryCandidate.latestResult?.rawScore ?? '—'} / {retryCandidate.latestResult?.maxScore ?? '—'}</div>
              <div><strong>Trạng thái công bố:</strong> {retryCandidate.publicationStatus === 'published' ? 'Đã công bố' : 'Chưa công bố'}</div>
              <div><strong>Số lượt thi đã thực hiện:</strong> {retryCandidate.attemptCount || 0}</div>
              <CFormLabel htmlFor='retryReasonCode'>Lý do cấp lại</CFormLabel>
              <CFormSelect id='retryReasonCode' value={retryReasonCode} onChange={(event) => setRetryReasonCode(event.target.value)}>
                {RETRY_REASON_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </CFormSelect>
              <CFormLabel htmlFor='retryReasonNote'>Ghi chú</CFormLabel>
              <CFormTextarea id='retryReasonNote' rows={3} value={retryReasonNote} onChange={(event) => setRetryReasonNote(event.target.value)} />
              <CAlert color='warning'>
                Thí sinh đã có kết quả từ lượt thi trước. Cấp lượt mới không xóa bài làm hoặc điểm cũ. Khi lượt mới chấm hoàn tất và hợp lệ, hệ thống dùng kết quả hợp lệ mới nhất theo chính sách phiên.
              </CAlert>
            </div>
          ) : null}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' disabled={grantingRetry} onClick={() => setRetryCandidate(null)}>Hủy</CButton>
          <CButton color='warning' disabled={grantingRetry || !retryReasonCode} onClick={handleGrantRetry}>
            {grantingRetry ? 'Đang cấp...' : 'Xác nhận cấp lượt thi mới'}
          </CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showOpenConfirm} backdrop='static' onClose={() => !changingOpenStatus && setShowOpenConfirm(false)} size='lg' alignment='center'>
        <CModalHeader><CModalTitle>Xác nhận mở thi chính thức</CModalTitle></CModalHeader>
        <CModalBody>
          <div className='d-flex flex-column gap-2'>
            <div><strong>Phiên:</strong> {row.code} - {row.name}</div>
            <div><strong>Thí sinh hợp lệ:</strong> {openPrecheck?.eligibleCandidates ?? 0}</div>
            <div><strong>Assignment confirmed:</strong> {openPrecheck?.confirmedAssignments ?? 0}</div>
            <div><strong>Đề đã khóa:</strong> {openPrecheck?.lockedExamForms ?? 0}</div>
            {openPrecheck?.errors?.length ? (
              <CAlert color='danger'>
                <div className='fw-semibold mb-2'>Không thể mở thi</div>
                <ul className='mb-0'>{openPrecheck.errors.map((item) => <li key={item}>{item}</li>)}</ul>
              </CAlert>
            ) : <CAlert color='success'>Phiên đủ điều kiện mở thi chính thức.</CAlert>}
          </div>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' disabled={changingOpenStatus} onClick={() => setShowOpenConfirm(false)}>Hủy</CButton>
          <CButton color='success' disabled={changingOpenStatus || openPrecheck?.canOpen !== true} onClick={async () => {
            const succeeded = await handleOpenExam()
            if (succeeded) setShowOpenConfirm(false)
          }}>{changingOpenStatus ? 'Đang mở...' : 'Xác nhận mở thi'}</CButton>
        </CModalFooter>
      </CModal>

      <CModal visible={showFinalizationModal} backdrop='static' onClose={() => !finalizingPreparation && setShowFinalizationModal(false)} size='lg' alignment='center'>
        <CModalHeader><CModalTitle>Xác nhận chốt phiên thi</CModalTitle></CModalHeader>
        <CModalBody>
          {(() => {
            const check = finalizationCheck?.sessions?.[0] || null
            return (
              <div className='d-flex flex-column gap-3'>
                <div><strong>Mã phiên:</strong> {check?.sessionCode || row.code}</div>
                <div><strong>Số đề sẽ khóa snapshot:</strong> {check?.examForms ?? 0}</div>
                <div><strong>Thí sinh hợp lệ:</strong> {check?.eligibleCandidates ?? 0}</div>
                <div><strong>Assignment đã phân phối:</strong> {check?.alreadyAssigned ?? 0}</div>
                <div><strong>Assignment sẽ xác nhận:</strong> {check?.provisionalAssignments ?? 0}</div>
                {check?.errors?.length ? (
                  <CAlert color='danger'>
                    <div className='fw-semibold mb-2'>Không thể chốt</div>
                    <ul className='mb-0'>{check.errors.map((item) => <li key={item}>{item}</li>)}</ul>
                  </CAlert>
                ) : null}
                {check?.warnings?.length ? (
                  <CAlert color='warning'>
                    <div className='fw-semibold mb-2'>Cảnh báo</div>
                    <ul className='mb-0'>{check.warnings.map((item) => <li key={item}>{item}</li>)}</ul>
                  </CAlert>
                ) : null}
                {check?.canFinalize ? <CAlert color='success'>Phiên đủ điều kiện chốt tổng thể.</CAlert> : null}
              </div>
            )
          })()}
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' disabled={finalizingPreparation} onClick={() => setShowFinalizationModal(false)}>Hủy</CButton>
          <CButton color='success' disabled={finalizingPreparation || !finalizationCheck?.sessions?.[0]?.canFinalize} onClick={handleFinalizePreparation}>
            {finalizingPreparation ? 'Đang chốt...' : 'Xác nhận chốt'}
          </CButton>
        </CModalFooter>
      </CModal>

      <AssessmentSessionCandidateImportModal
        visible={showCandidateImportModal}
        sessionId={sessionId}
        onClose={() => setShowCandidateImportModal(false)}
        onImported={handleCandidateImported}
      />

      <CModal visible={showCandidateManualModal} onClose={() => !savingCandidate && setShowCandidateManualModal(false)}>
        <CModalHeader>
          <CModalTitle>Thêm thí sinh thủ công</CModalTitle>
        </CModalHeader>
        <CModalBody>
          <div className='d-flex flex-column gap-3'>
            <div>
              <CFormLabel>Mã học viên</CFormLabel>
              <CFormInput
                value={manualCandidateForm.studentCode}
                onChange={(event) => {
                  setManualCandidateForm((current) => ({ ...current, studentCode: event.target.value }))
                  setManualCandidateLookup(null)
                }}
                placeholder='VD: HCCT0001'
              />
            </div>
            <div className='d-flex gap-2'>
              <CButton color='info' variant='outline' onClick={handleLookupManualCandidate} disabled={lookupCandidateLoading || savingCandidate}>
                {lookupCandidateLoading ? 'Đang tra cứu...' : 'Tra cứu Learner'}
              </CButton>
            </div>
            {manualCandidateLookup?.learner ? (
              <div className='border rounded p-3'>
                <div><strong>Learner:</strong> {manualCandidateLookup.learner.code} - {manualCandidateLookup.learner.fullName || '—'}</div>
                <div><strong>Ngày sinh:</strong> {manualCandidateLookup.learner.dateOfBirth || '—'}</div>
                <div><strong>Trạng thái hồ sơ:</strong> {manualCandidateLookup.learner.learnerStatus || '—'}</div>
                {manualCandidateLookup.alreadyEnrolled ? (
                  <CAlert color='warning' className='mt-2 mb-0'>Learner đã được ghi danh trong phiên thi này.</CAlert>
                ) : (
                  <CAlert color='success' className='mt-2 mb-0'>Learner hợp lệ. Bạn có thể xác nhận ghi danh.</CAlert>
                )}
              </div>
            ) : null}
            <div className='small text-body-secondary'>
              Tab Thí sinh chỉ ghi danh Learner đã tồn tại. Nếu chưa có Learner, vui lòng tạo trong Learner Management.
            </div>
          </div>
        </CModalBody>
        <CModalFooter>
          <CButton color='secondary' variant='outline' onClick={() => setShowCandidateManualModal(false)} disabled={savingCandidate}>Đóng</CButton>
          <CButton color='primary' onClick={handleAddCandidateManual} disabled={savingCandidate || !manualCandidateLookup?.learner || manualCandidateLookup?.alreadyEnrolled}>
            {savingCandidate ? 'Đang lưu...' : 'Thêm thí sinh'}
          </CButton>
        </CModalFooter>
      </CModal>
    </CRow>
  )
}
