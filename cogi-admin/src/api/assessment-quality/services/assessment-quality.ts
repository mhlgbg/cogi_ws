import { extractRelationRef, mergeTenantWhere, resolveCurrentTenantId, whereByParam } from '../../../utils/tenant-scope';

const ASSESSMENT_VERSION_UID = 'api::assessment-version.assessment-version';
const SESSION_EXAM_FORM_UID = 'api::session-exam-form.session-exam-form';
const ASSESSMENT_UID = 'api::assessment.assessment';

const RUNNER_TYPES = new Set(['single_choice', 'multiple_choice', 'true_false', 'short_answer', 'essay', 'fill_blank']);
const AUTO_TYPES = new Set(['single_choice', 'multiple_choice', 'true_false']);
const MANUAL_TYPES = new Set(['short_answer', 'essay', 'fill_blank', 'ordering', 'matching']);

function relationId(value: any) {
  return Number(value?.id ?? value ?? 0);
}

function normalizeText(value: unknown) {
  return String(value ?? '').trim();
}

function summarizeQuestionText(value: unknown) {
  const text = normalizeText(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

function makeIssue(severity: 'error' | 'warning', code: string, section: any, question: any, index: number, message: string) {
  return {
    severity,
    code,
    sectionId: normalizeText(section?.id || section?.documentId || ''),
    sectionDocumentId: normalizeText(section?.documentId || ''),
    sectionCode: normalizeText(section?.code || ''),
    sectionTitle: normalizeText(section?.title || ''),
    questionId: normalizeText(question?.id || question?.documentId || ''),
    questionDocumentId: normalizeText(question?.documentId || ''),
    questionCode: normalizeText(question?.code || ''),
    questionNumber: index,
    questionSummary: summarizeQuestionText(question?.questionText || question?.title || ''),
    message,
  };
}

async function loadVersionDetail(versionRef: unknown, tenantId: number | string, trx?: any) {
  const numericId = Number(extractRelationRef(versionRef) || 0);
  const where = numericId > 0
    ? mergeTenantWhere({ id: numericId }, tenantId)
    : mergeTenantWhere({ documentId: String(extractRelationRef(versionRef) || '') }, tenantId);
  const params: any = {
    where,
    populate: {
      assessment: { populate: { subject: { select: ['id', 'documentId', 'code', 'title'] }, tenant: { select: ['id', 'documentId', 'code'] } } },
      tenant: { select: ['id', 'documentId', 'code'] },
      sections: {
        populate: {
          questions: {
            populate: {
              question: { populate: ['options', 'subject', 'tenant'] },
            },
          },
        },
      },
    },
  };
  if (trx) params.transacting = trx;
  return strapi.db.query(ASSESSMENT_VERSION_UID).findOne(params);
}

export function assessVersionQuality(version: any, tenantId: number | string) {
  const issues: any[] = [];
  const sections = Array.isArray(version?.sections) ? version.sections : [];
  let totalQuestions = 0;
  let totalPoints = 0;

  if (!version?.assessment?.id) issues.push(makeIssue('error', 'ASSESSMENT_MISSING', null, null, 0, 'Assessment nguồn không tồn tại'));
  if (!normalizeText(version?.assessment?.subject?.id || version?.assessment?.subject?.documentId)) {
    issues.push(makeIssue('error', 'ASSESSMENT_SUBJECT_MISSING', null, null, 0, 'Assessment chưa có Subject'));
  }

  if (sections.length === 0) {
    issues.push(makeIssue('error', 'SECTIONS_EMPTY', null, null, 0, 'Assessment Version không có Section'));
  }

  sections.forEach((section: any, sectionIndex: number) => {
    if (!normalizeText(section?.code || section?.title)) {
      issues.push(makeIssue('error', 'SECTION_IDENTITY_MISSING', section, null, sectionIndex + 1, 'Section thiếu mã hoặc tên'));
    }
    const questions = Array.isArray(section?.assessmentQuestions)
      ? section.assessmentQuestions
      : (Array.isArray(section?.questions) ? section.questions : []);
    if (questions.length === 0) {
      issues.push(makeIssue('error', 'SECTION_EMPTY', section, null, sectionIndex + 1, 'Section không có câu hỏi'));
    }

    questions.forEach((placement: any, questionIndex: number) => {
      totalQuestions += 1;
      const question = placement?.question || placement;
      const points = Number(placement?.points || 0);
      if (!Number.isFinite(points) || points <= 0) {
        issues.push(makeIssue('error', 'POINTS_INVALID', section, question, questionIndex + 1, 'Điểm câu hỏi phải lớn hơn 0'));
      }
      totalPoints += Number.isFinite(points) ? points : 0;

      if (!question?.id && !question?.documentId) {
        issues.push(makeIssue('error', 'QUESTION_REFERENCE_BROKEN', section, question, questionIndex + 1, 'Câu hỏi tham chiếu không tồn tại'));
        return;
      }
      if (!normalizeText(question?.questionText) && !normalizeText(question?.title)) {
        issues.push(makeIssue('error', 'QUESTION_TEXT_MISSING', section, question, questionIndex + 1, 'Câu hỏi thiếu nội dung'));
      }

      const type = normalizeText(question?.type);
      if (!RUNNER_TYPES.has(type)) {
        issues.push(makeIssue('error', 'QUESTION_TYPE_UNSUPPORTED', section, question, questionIndex + 1, `Loại câu hỏi "${type || 'unknown'}" chưa được Runner hỗ trợ`));
      }

      if (AUTO_TYPES.has(type)) {
        const options = Array.isArray(question?.options) ? question.options : [];
        if (options.length < 2) {
          issues.push(makeIssue('error', 'OPTIONS_INSUFFICIENT', section, question, questionIndex + 1, 'Câu trắc nghiệm cần ít nhất 2 phương án'));
        }
        const correctOptions = options.filter((option: any) => option?.isCorrect === true);
        if (type === 'single_choice' || type === 'true_false') {
          if (correctOptions.length !== 1) {
            issues.push(makeIssue('error', 'CORRECT_OPTION_COUNT', section, question, questionIndex + 1,
              correctOptions.length === 0
                ? 'Chưa có phương án đúng'
                : 'Cần đúng 1 phương án đúng'));
          }
        } else if (correctOptions.length === 0) {
          issues.push(makeIssue('error', 'CORRECT_OPTION_COUNT', section, question, questionIndex + 1, 'Câu nhiều đáp án chưa có phương án đúng'));
        }
      }

      if (MANUAL_TYPES.has(type)) {
        if (type === 'essay' || type === 'short_answer' || type === 'fill_blank') {
          if (normalizeText(question?.correctAnswer) === '') {
            issues.push(makeIssue('warning', 'MANUAL_ANSWER_NOT_CONFIGURED', section, question, questionIndex + 1,
              'Câu tự luận/trả lời ngắn có thể cần chấm thủ công'));
          }
        }
      }

      if (relationId(question?.tenant) && String(question.tenant.id) !== String(tenantId)) {
        issues.push(makeIssue('error', 'QUESTION_TENANT_MISMATCH', section, question, questionIndex + 1, 'Câu hỏi thuộc tenant khác'));
      }
    });
  });

  const duration = Number(version?.durationMinutes || 0);
  if (!Number.isInteger(duration) || duration <= 0) {
    issues.push(makeIssue('error', 'DURATION_INVALID', null, null, 0, 'Thời lượng Assessment Version không hợp lệ'));
  }
  if (totalPoints <= 0) {
    issues.push(makeIssue('error', 'TOTAL_POINTS_INVALID', null, null, 0, 'Tổng điểm không hợp lệ'));
  }

  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  return {
    version: {
      id: version?.id || null,
      documentId: version?.documentId || null,
      code: version?.code || '',
      title: version?.title || '',
      versionStatus: version?.versionStatus || 'draft',
    },
    totalSections: sections.length,
    totalQuestions,
    totalPoints,
    errorCount: errors.length,
    warningCount: warnings.length,
    canUseForExam: errors.length === 0,
    errors,
    warnings,
  };
}

export async function checkAssessmentVersionQuality(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const ref = ctx.params?.id || ctx.params?.documentId || ctx.params?.versionId;
  const version = await loadVersionDetail(ref, tenantId);
  if (!version?.id) throw Object.assign(new Error('Assessment Version không tồn tại'), { status: 404 });
  return assessVersionQuality(version, tenantId);
}

export async function checkSessionExamFormQuality(ctx: any) {
  const tenantId = resolveCurrentTenantId(ctx);
  const formId = ctx.params?.id || ctx.params?.formId;
  const form = await strapi.db.query(SESSION_EXAM_FORM_UID).findOne({
    where: mergeTenantWhere(whereByParam(formId), tenantId),
    populate: ['assessmentSession', 'assessment', 'assessmentVersion', 'tenant'],
  });
  if (!form?.id) throw Object.assign(new Error('Session Exam Form không tồn tại'), { status: 404 });
  const versionRef = relationId(form.assessmentVersion);
  if (!versionRef) throw Object.assign(new Error('Session Exam Form thiếu Assessment Version'), { status: 409 });
  const version = await loadVersionDetail(versionRef, tenantId);
  if (!version?.id) throw Object.assign(new Error('Assessment Version không tồn tại'), { status: 404 });

  const result = assessVersionQuality(version, tenantId);
  return {
    form: {
      id: form.id,
      documentId: form.documentId || null,
      status: form.status || 'draft',
      assessmentSessionId: relationId(form.assessmentSession),
      assessmentId: relationId(form.assessment),
      assessmentVersionId: relationId(form.assessmentVersion),
    },
    ...result,
  };
}
