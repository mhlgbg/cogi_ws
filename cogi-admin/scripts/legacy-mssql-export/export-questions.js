#!/usr/bin/env node
const path = require('path');
const minimist = require('minimist');
const { createMssqlClient, testConnection } = require('./lib/mssql-client');
const {
  listSubjects,
  getSubject,
  getDifficultyCatalog,
  getKnowledgeCatalog,
  getQuestionsBySubject,
  getOptionsByQuestionIds,
} = require('./lib/data-reader');
const { validateAndConvertQuestion, normalizeText } = require('./lib/validator');
const { toSubjectPayload, toKnowledgeNodePayload, buildImportPackage } = require('./lib/converter');
const {
  ensureDir,
  writeJson,
  writeErrorsCsv,
  buildSubjectReport,
  buildOutputPaths,
  sanitizeWindowsFileName,
} = require('./lib/report');

function printUsage() {
  console.log(`
Sử dụng:
  node export-questions.js --check-connection
  node export-questions.js --list
  node export-questions.js --all [--status draft|active]
  node export-questions.js --subject <MaMon> [--limit 20] [--status draft|active]
  node export-questions.js --subjects <MaMon1,MaMon2,...> [--limit 20] [--status draft|active]
`);
}

function parseSubjectCodes(argv) {
  if (argv.subject) return [String(argv.subject).trim()].filter(Boolean);
  if (!argv.subjects) return [];
  return String(argv.subjects)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseLimit(argv) {
  if (argv.limit === undefined || argv.limit === null || argv.limit === '') return null;
  const limit = Number(argv.limit);
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error('--limit phải là số nguyên dương.');
  }
  return limit;
}

function parseStatus(argv) {
  const raw = normalizeText(argv.status || 'draft').toLowerCase();
  if (!['draft', 'active'].includes(raw)) {
    throw new Error('--status chỉ nhận draft hoặc active.');
  }
  return raw;
}

function renderSubjectsTable(rows) {
  const tableRows = rows.map((row) => ({
    MaMon: row.MaMon,
    TenMon: row.TenMon,
    TongSoCau: Number(row.TotalQuestions || 0),
    TracNghiem: Number(row.ObjectiveQuestions || 0),
    TuLuan: Number(row.EssayQuestions || 0),
  }));
  console.table(tableRows);
}

function groupOptionsByQuestionId(options) {
  const map = new Map();
  for (const option of options || []) {
    const key = Number(option.CauHoiId);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(option);
  }
  return map;
}

async function exportOneSubject(pool, subjectCode, options) {
  const subjectRow = await getSubject(pool, subjectCode);
  if (!subjectRow) {
    throw new Error(`Không tìm thấy môn học: ${subjectCode}`);
  }

  const [difficultyRows, knowledgeRows, sourceQuestions] = await Promise.all([
    getDifficultyCatalog(pool, subjectCode),
    getKnowledgeCatalog(pool, subjectCode),
    getQuestionsBySubject(pool, subjectCode, options.limit),
  ]);

  const questionIds = sourceQuestions.map((item) => Number(item.CauHoiId)).filter((id) => Number.isInteger(id));
  const optionRows = await getOptionsByQuestionIds(pool, questionIds);
  const optionsByQuestionId = groupOptionsByQuestionId(optionRows);

  const subject = toSubjectPayload(subjectRow);
  const lookup = {
    difficultyById: new Map(difficultyRows.map((item) => [Number(item.DoKhoId), item])),
    knowledgeById: new Map(knowledgeRows.map((item) => [Number(item.PhanLoaiKienThucId), item])),
  };

  const exportedQuestions = [];
  const warningRows = [];
  const errorRows = [];
  const usedKnowledgeNodeIds = new Set();
  const questionCodeSet = new Set();

  for (const question of sourceQuestions) {
    const candidateOptions = optionsByQuestionId.get(Number(question.CauHoiId)) || [];
    const result = validateAndConvertQuestion(question, candidateOptions, lookup, options.status);

    for (const warning of result.warnings || []) {
      warningRows.push({
        CauHoiId: question.CauHoiId,
        MaMon: question.MaMon,
        code: warning.code,
        reason: warning.reason,
      });
    }
    if (!result.valid) {
      for (const error of result.errors || []) {
        errorRows.push({
          CauHoiId: question.CauHoiId,
          MaMon: question.MaMon,
          ErrorCode: error.code,
          Reason: error.reason,
          Details: '',
        });
      }
      continue;
    }

    if (questionCodeSet.has(result.question.code)) {
      errorRows.push({
        CauHoiId: question.CauHoiId,
        MaMon: question.MaMon,
        ErrorCode: 'DUPLICATE_QUESTION_CODE',
        Reason: `Trùng mã câu hỏi trong file export: ${result.question.code}`,
        Details: '',
      });
      continue;
    }
    questionCodeSet.add(result.question.code);
    usedKnowledgeNodeIds.add(Number(question.PhanLoaiKienThucId));
    exportedQuestions.push(result.question);
  }

  const knowledgeNodes = knowledgeRows
    .filter((item) => usedKnowledgeNodeIds.has(Number(item.PhanLoaiKienThucId)))
    .map(toKnowledgeNodePayload);

  const payload = buildImportPackage({
    subject,
    knowledgeNodes,
    questions: exportedQuestions,
    isSample: Boolean(options.limit),
  });

  const outputDir = options.outputDir || path.join(__dirname, 'output');
  ensureDir(outputDir);
  const paths = buildOutputPaths(outputDir, subjectCode, {
    fileBase: options.fileBase || sanitizeWindowsFileName(subjectCode, 'subject'),
  });
  writeJson(paths.jsonPath, payload);
  writeErrorsCsv(paths.errorsCsvPath, errorRows);
  const report = buildSubjectReport({
    subject,
    sourceQuestions,
    exportedQuestions,
    exportedOptionsCount: exportedQuestions.reduce((sum, q) => sum + (Array.isArray(q.options) ? q.options.length : 0), 0),
    warnings: warningRows,
    errors: errorRows,
    status: options.status,
    limit: options.limit,
  });
  writeJson(paths.reportPath, report);

  return {
    subjectCode,
    outputFileBase: options.fileBase || sanitizeWindowsFileName(subjectCode, 'subject'),
    jsonPath: paths.jsonPath,
    reportPath: paths.reportPath,
    errorsCsvPath: paths.errorsCsvPath,
    report,
    payload,
  };
}

function ensureQuestionCorrectAnswerConsistency(question) {
  const type = normalizeText(question?.type).toLowerCase();
  const options = Array.isArray(question?.options) ? question.options : [];
  const correctLabels = options.filter((item) => item?.isCorrect === true).map((item) => normalizeText(item?.label));
  if (correctLabels.length === 0) {
    return { valid: false, reason: `Câu ${question?.code || '?'} không có phương án đúng.` };
  }

  if (type === 'single_choice') {
    if (correctLabels.length !== 1) {
      return { valid: false, reason: `Câu ${question?.code || '?'} single_choice có ${correctLabels.length} phương án đúng.` };
    }
    const correctAnswer = normalizeText(question?.correctAnswer);
    if (!correctAnswer || correctAnswer !== correctLabels[0]) {
      return { valid: false, reason: `Câu ${question?.code || '?'} có correctAnswer không khớp phương án đúng.` };
    }
    return { valid: true };
  }

  if (type === 'multiple_choice') {
    const answerList = Array.isArray(question?.correctAnswer)
      ? question.correctAnswer.map((item) => normalizeText(item)).filter(Boolean)
      : [];
    const answerSet = new Set(answerList);
    if (answerSet.size !== answerList.length) {
      return { valid: false, reason: `Câu ${question?.code || '?'} multiple_choice có correctAnswer trùng lặp.` };
    }
    if (answerSet.size !== correctLabels.length) {
      return { valid: false, reason: `Câu ${question?.code || '?'} multiple_choice có correctAnswer không khớp số phương án đúng.` };
    }
    for (const label of correctLabels) {
      if (!answerSet.has(label)) {
        return { valid: false, reason: `Câu ${question?.code || '?'} multiple_choice thiếu correctAnswer ${label}.` };
      }
    }
    return { valid: true };
  }

  return { valid: true };
}

function verifyExportPackage(payload, report, subjectCode) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, reason: `Payload môn ${subjectCode} không hợp lệ.` };
  }
  if (payload.format !== 'cogi.question-bank.import.v1') {
    return { valid: false, reason: `Payload môn ${subjectCode} sai format.` };
  }
  if (!Array.isArray(payload.subjects) || payload.subjects.length !== 1) {
    return { valid: false, reason: `Payload môn ${subjectCode} phải có đúng 1 subject.` };
  }

  const subject = payload.subjects[0] || {};
  if (normalizeText(subject.code) !== normalizeText(subjectCode)) {
    return { valid: false, reason: `Subject code trong payload (${subject.code || ''}) không khớp mã môn ${subjectCode}.` };
  }

  const questions = Array.isArray(payload.questions) ? payload.questions : [];
  const knowledgeNodes = Array.isArray(payload.knowledgeNodes) ? payload.knowledgeNodes : [];
  const knowledgeCodes = new Set(knowledgeNodes.map((item) => normalizeText(item?.code)).filter(Boolean));
  const questionCodeSet = new Set();

  for (const question of questions) {
    const qCode = normalizeText(question?.code);
    if (!qCode) return { valid: false, reason: `Môn ${subjectCode} có câu hỏi thiếu code.` };
    if (questionCodeSet.has(qCode)) {
      return { valid: false, reason: `Môn ${subjectCode} có trùng question.code: ${qCode}.` };
    }
    questionCodeSet.add(qCode);

    if (normalizeText(question?.subjectCode) !== normalizeText(subjectCode)) {
      return { valid: false, reason: `Câu ${qCode} không thuộc đúng subjectCode ${subjectCode}.` };
    }

    const knCode = normalizeText(question?.knowledgeNodeCode);
    if (knCode && !knowledgeCodes.has(knCode)) {
      return { valid: false, reason: `Câu ${qCode} tham chiếu knowledgeNodeCode không hợp lệ: ${knCode}.` };
    }

    const consistency = ensureQuestionCorrectAnswerConsistency(question);
    if (!consistency.valid) return { valid: false, reason: consistency.reason };
  }

  const exportedOptions = questions.reduce((sum, item) => sum + (Array.isArray(item?.options) ? item.options.length : 0), 0);
  if (Number(report?.totals?.exportedQuestions || 0) !== questions.length) {
    return { valid: false, reason: `Môn ${subjectCode} lệch exportedQuestions giữa JSON và report.` };
  }
  if (Number(report?.totals?.exportedOptions || 0) !== exportedOptions) {
    return { valid: false, reason: `Môn ${subjectCode} lệch exportedOptions giữa JSON và report.` };
  }

  return { valid: true };
}

function buildSchoolSummaryPayload({
  generatedAt,
  status,
  totalSubjects,
  subjectsWithQuestions,
  succeeded,
  failed,
  subjectRows,
}) {
  const totals = {
    generatedAt,
    exportStatus: status,
    totalSubjects,
    subjectsWithQuestions,
    subjectsExportedSuccessfully: succeeded.length,
    subjectsFailed: failed.length,
    sourceQuestions: 0,
    objectiveQuestions: 0,
    essayQuestionsSkipped: 0,
    exportedQuestions: 0,
    excludedQuestions: 0,
    exportedOptions: 0,
    warningCount: 0,
    errorCount: 0,
  };

  const detailByCode = new Map();
  for (const item of succeeded) detailByCode.set(item.subjectCode, item);
  for (const item of failed) detailByCode.set(item.subjectCode, item);

  const details = subjectRows.map((row) => {
    const subjectCode = normalizeText(row?.MaMon);
    const detail = detailByCode.get(subjectCode) || {};
    const reportTotals = detail?.report?.totals || {};
    if (detail?.report?.totals) {
      totals.sourceQuestions += Number(reportTotals.sourceQuestions || 0);
      totals.objectiveQuestions += Number(reportTotals.objectiveQuestions || 0);
      totals.essayQuestionsSkipped += Number(reportTotals.essayQuestionsSkipped || 0);
      totals.exportedQuestions += Number(reportTotals.exportedQuestions || 0);
      totals.excludedQuestions += Number(reportTotals.excludedQuestions || 0);
      totals.exportedOptions += Number(reportTotals.exportedOptions || 0);
      totals.warningCount += Number(reportTotals.warningCount || 0);
      totals.errorCount += Number(reportTotals.errorCount || 0);
    } else {
      totals.sourceQuestions += Number(row?.TotalQuestions || 0);
      totals.objectiveQuestions += Number(row?.ObjectiveQuestions || 0);
      totals.essayQuestionsSkipped += Number(row?.EssayQuestions || 0);
    }

    return {
      subjectCode,
      subjectTitle: row?.TenMon || '',
      source: {
        totalQuestions: Number(row?.TotalQuestions || 0),
        objectiveQuestions: Number(row?.ObjectiveQuestions || 0),
        essayQuestions: Number(row?.EssayQuestions || 0),
      },
      status: detail?.status || 'not_exported',
      message: detail?.message || '',
      totals: detail?.report?.totals || null,
      output: detail?.jsonPath
        ? {
            jsonPath: detail.jsonPath,
            reportPath: detail.reportPath,
            errorsCsvPath: detail.errorsCsvPath,
          }
        : null,
    };
  });

  return {
    format: 'cogi.question-bank.export.summary.v1',
    generatedAt,
    totals,
    subjects: details,
  };
}

async function exportAllSubjects(pool, options) {
  const subjects = await listSubjects(pool);
  const outputDir = path.join(__dirname, 'output', 'full-export');
  ensureDir(outputDir);

  const succeeded = [];
  const failed = [];

  for (const row of subjects) {
    const subjectCode = normalizeText(row?.MaMon);
    if (!subjectCode) continue;
    console.log(`\nĐang export môn ${subjectCode}...`);
    try {
      const result = await exportOneSubject(pool, subjectCode, {
        limit: null,
        status: options.status,
        outputDir,
        fileBase: sanitizeWindowsFileName(subjectCode, 'subject'),
      });
      const validation = verifyExportPackage(result.payload, result.report, subjectCode);
      if (!validation.valid) {
        failed.push({
          subjectCode,
          status: 'failed',
          message: validation.reason,
          report: result.report,
          jsonPath: result.jsonPath,
          reportPath: result.reportPath,
          errorsCsvPath: result.errorsCsvPath,
        });
        console.log(`Export lỗi môn ${subjectCode}: ${validation.reason}`);
      } else {
        succeeded.push({
          ...result,
          status: 'success',
          message: '',
        });
        console.log(`Đã tạo: ${result.jsonPath}`);
        console.log(`Đã tạo: ${result.reportPath}`);
        console.log(`Đã tạo: ${result.errorsCsvPath}`);
      }
    } catch (error) {
      failed.push({
        subjectCode,
        status: 'failed',
        message: error.message,
      });
      console.log(`Export lỗi môn ${subjectCode}: ${error.message}`);
    }
  }

  const generatedAt = new Date().toISOString();
  const summaryPayload = buildSchoolSummaryPayload({
    generatedAt,
    status: options.status,
    totalSubjects: subjects.length,
    subjectsWithQuestions: subjects.filter((item) => Number(item?.TotalQuestions || 0) > 0).length,
    succeeded,
    failed,
    subjectRows: subjects,
  });

  const summaryPath = path.join(outputDir, 'export-summary.json');
  writeJson(summaryPath, summaryPayload);
  console.log(`\nĐã tạo: ${summaryPath}`);
  console.log(
    `Tổng kết: tổng môn=${summaryPayload.totals.totalSubjects}, thành công=${summaryPayload.totals.subjectsExportedSuccessfully}, lỗi=${summaryPayload.totals.subjectsFailed}, câu hợp lệ=${summaryPayload.totals.exportedQuestions}, câu bị loại=${summaryPayload.totals.excludedQuestions}`,
  );

  return {
    outputDir,
    summaryPath,
    summary: summaryPayload,
  };
}

async function main() {
  const argv = minimist(process.argv.slice(2), {
    boolean: ['list', 'check-connection', 'help', 'all'],
    string: ['subject', 'subjects', 'status'],
    alias: { h: 'help' },
  });

  if (argv.help) {
    printUsage();
    return;
  }

  const doList = argv.list === true;
  const doCheckConnection = argv['check-connection'] === true;
  const doAll = argv.all === true;
  const subjectCodes = parseSubjectCodes(argv);
  const hasExport = doAll || subjectCodes.length > 0;
  if (!doList && !doCheckConnection && !hasExport) {
    printUsage();
    throw new Error('Thiếu tham số thao tác. Dùng --list hoặc --all hoặc --subject/--subjects.');
  }

  const limit = parseLimit(argv);
  if (doAll && limit !== null) {
    throw new Error('--all không hỗ trợ --limit.');
  }
  const status = parseStatus(argv);
  let pool;
  try {
    pool = await createMssqlClient();
    await testConnection(pool);
    console.log('Kết nối MSSQL thành công.');

    if (doCheckConnection) return;

    if (doList) {
      const rows = await listSubjects(pool);
      renderSubjectsTable(rows);
      return;
    }

    if (doAll) {
      await exportAllSubjects(pool, { status });
      return;
    }

    for (const subjectCode of subjectCodes) {
      console.log(`\nĐang export môn ${subjectCode}...`);
      const result = await exportOneSubject(pool, subjectCode, { limit, status });
      console.log(`Đã tạo: ${result.jsonPath}`);
      console.log(`Đã tạo: ${result.reportPath}`);
      console.log(`Đã tạo: ${result.errorsCsvPath}`);
      console.log(
        `Tổng nguồn=${result.report.totals.sourceQuestions}, hợp lệ=${result.report.totals.exportedQuestions}, lỗi=${result.report.totals.uniqueErrorQuestionCount}, cảnh báo=${result.report.totals.warningCount}`,
      );
    }
  } finally {
    if (pool) {
      await pool.close();
    }
  }
}

main().catch((error) => {
  console.error(`Lỗi: ${error.message}`);
  process.exitCode = 1;
});
