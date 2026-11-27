function toSubjectPayload(subjectRow) {
  return {
    code: String(subjectRow?.MaMon || '').trim(),
    title: String(subjectRow?.TenMon || '').trim() || String(subjectRow?.MaMon || '').trim(),
  };
}

function toKnowledgeNodePayload(knowledgeRow) {
  return {
    code: `HCTD-TN-K-${knowledgeRow.PhanLoaiKienThucId}`,
    title: String(knowledgeRow?.TenHienThi || '').trim() || `Phân loại ${knowledgeRow.PhanLoaiKienThucId}`,
    subjectCode: String(knowledgeRow?.MaMonHoc || '').trim(),
  };
}

function buildImportPackage({ subject, knowledgeNodes, questions, isSample = false }) {
  const pkg = {
    format: 'cogi.question-bank.import.v1',
    subjects: [subject],
    knowledgeNodes,
    questions,
  };

  if (isSample) {
    pkg.packageNote = 'sample_limit_export';
  }

  return pkg;
}

module.exports = {
  toSubjectPayload,
  toKnowledgeNodePayload,
  buildImportPackage,
};
