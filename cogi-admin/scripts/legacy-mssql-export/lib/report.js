const fs = require('fs');
const path = require('path');

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, payload) {
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function sanitizeWindowsFileName(value, fallback = 'subject') {
  const raw = String(value || '').trim();
  if (!raw) return fallback;
  const sanitized = raw
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_\.]+|[_\.]+$/g, '');
  return sanitized || fallback;
}

function csvEscape(value) {
  const text = String(value ?? '');
  if (text.includes(',') || text.includes('"') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function writeErrorsCsv(filePath, rows) {
  const header = 'CauHoiId,MaMon,ErrorCode,Reason,Details';
  const lines = [header];
  for (const row of rows || []) {
    lines.push(
      [
        csvEscape(row.CauHoiId),
        csvEscape(row.MaMon),
        csvEscape(row.ErrorCode),
        csvEscape(row.Reason),
        csvEscape(row.Details),
      ].join(','),
    );
  }
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');
}

function countBy(items, keySelector) {
  const result = {};
  for (const item of items || []) {
    const key = String(keySelector(item) || '');
    if (!key) continue;
    result[key] = (result[key] || 0) + 1;
  }
  return result;
}

function buildSubjectReport({
  subject,
  sourceQuestions,
  exportedQuestions,
  exportedOptionsCount,
  warnings,
  errors,
  status,
  limit,
}) {
  const objectiveSource = sourceQuestions.filter((q) => Number(q.LaTuLuan || 0) === 0);
  const essaySource = sourceQuestions.filter((q) => Number(q.LaTuLuan || 0) === 1);
  const uniqueErrorQuestionIds = new Set(errors.map((item) => item.CauHoiId).filter(Boolean));
  return {
    generatedAt: new Date().toISOString(),
    subjectCode: subject.code,
    subjectTitle: subject.title,
    options: {
      exportStatus: status,
      limit: limit || null,
      sampleExport: Boolean(limit),
    },
    totals: {
      sourceQuestions: sourceQuestions.length,
      objectiveQuestions: objectiveSource.length,
      essayQuestionsSkipped: essaySource.length,
      exportedQuestions: exportedQuestions.length,
      exportedOptions: exportedOptionsCount,
      excludedQuestions: uniqueErrorQuestionIds.size,
      warningCount: warnings.length,
      errorCount: errors.length,
      uniqueErrorQuestionCount: uniqueErrorQuestionIds.size,
    },
    difficultyStats: countBy(exportedQuestions, (item) => item.difficulty),
    knowledgeNodeStats: countBy(exportedQuestions, (item) => item.knowledgeNodeCode),
    warningStats: countBy(warnings, (item) => item.code),
    errorStats: countBy(errors, (item) => item.ErrorCode),
  };
}

function buildOutputPaths(outputDir, subjectCode, options = {}) {
  const fileBase = sanitizeWindowsFileName(options.fileBase || subjectCode, 'subject');
  return {
    jsonPath: path.join(outputDir, `${fileBase}.json`),
    reportPath: path.join(outputDir, `${fileBase}-report.json`),
    errorsCsvPath: path.join(outputDir, `${fileBase}-errors.csv`),
  };
}

module.exports = {
  ensureDir,
  writeJson,
  writeErrorsCsv,
  buildSubjectReport,
  buildOutputPaths,
  sanitizeWindowsFileName,
};
