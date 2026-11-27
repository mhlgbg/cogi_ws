import {
  CAlert,
  CBadge,
  CButton,
  CModal,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CModalTitle,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'

export default function ExamQualityModal({ visible, report, loading = false, onClose, onEditQuestion }) {
  const issues = [...(report?.errors || []), ...(report?.warnings || [])]
  return (
    <CModal visible={visible} onClose={onClose} size='xl' scrollable>
      <CModalHeader><CModalTitle>Kiểm tra chất lượng đề</CModalTitle></CModalHeader>
      <CModalBody>
        {loading ? <CAlert color='info'>Đang kiểm tra đề...</CAlert> : null}
        {!loading && report ? (
          <>
            <div className='d-flex gap-2 flex-wrap mb-3'>
              <CBadge color='secondary'>Section: {report.totalSections ?? 0}</CBadge>
              <CBadge color='secondary'>Câu hỏi: {report.totalQuestions ?? 0}</CBadge>
              <CBadge color='secondary'>Tổng điểm: {report.totalPoints ?? 0}</CBadge>
              <CBadge color={report.errorCount ? 'danger' : 'success'}>Lỗi: {report.errorCount ?? 0}</CBadge>
              <CBadge color={report.warningCount ? 'warning' : 'success'}>Cảnh báo: {report.warningCount ?? 0}</CBadge>
            </div>
            {report.canUseForExam ? <CAlert color='success'>Đề đủ điều kiện làm bài.</CAlert> : <CAlert color='danger'>Đề chưa đủ điều kiện làm bài.</CAlert>}
            {issues.length === 0 ? <CAlert color='success'>Không phát hiện lỗi hoặc cảnh báo.</CAlert> : (
              <CTable responsive hover>
                <CTableHead>
                  <CTableRow>
                    <CTableHeaderCell>Mức</CTableHeaderCell>
                    <CTableHeaderCell>Mã lỗi</CTableHeaderCell>
                    <CTableHeaderCell>Section</CTableHeaderCell>
                    <CTableHeaderCell>Câu</CTableHeaderCell>
                    <CTableHeaderCell>Nội dung rút gọn</CTableHeaderCell>
                    <CTableHeaderCell>Thông báo</CTableHeaderCell>
                    <CTableHeaderCell>Thao tác</CTableHeaderCell>
                  </CTableRow>
                </CTableHead>
                <CTableBody>
                  {issues.map((issue, index) => (
                    <CTableRow key={`${issue.code}-${issue.questionId}-${index}`}>
                      <CTableDataCell><CBadge color={issue.severity === 'error' ? 'danger' : 'warning'}>{issue.severity}</CBadge></CTableDataCell>
                      <CTableDataCell>{issue.code}</CTableDataCell>
                      <CTableDataCell>{issue.sectionCode || issue.sectionDocumentId || '—'}</CTableDataCell>
                      <CTableDataCell>{issue.questionNumber ? `${issue.questionNumber}. ${issue.questionCode || issue.questionDocumentId || '—'}` : '—'}</CTableDataCell>
                      <CTableDataCell>{issue.questionSummary || '—'}</CTableDataCell>
                      <CTableDataCell>{issue.message}</CTableDataCell>
                      <CTableDataCell>
                        {issue.questionId ? <CButton size='sm' color='secondary' variant='outline' onClick={() => onEditQuestion?.(issue)}>Sửa câu hỏi</CButton> : '—'}
                      </CTableDataCell>
                    </CTableRow>
                  ))}
                </CTableBody>
              </CTable>
            )}
          </>
        ) : null}
      </CModalBody>
      <CModalFooter><CButton color='secondary' variant='outline' onClick={onClose}>Đóng</CButton></CModalFooter>
    </CModal>
  )
}
