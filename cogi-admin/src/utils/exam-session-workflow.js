const EXAM_SESSION_ALLOWED_TRANSITIONS = {
  draft: ['ready'],
  ready: [],
};

function normalizeList(value) {
  return Array.isArray(value) ? value : [];
}

function validateStatusTransition(fromStatus, toStatus) {
  const from = String(fromStatus || '').trim().toLowerCase();
  const to = String(toStatus || '').trim().toLowerCase();

  if (!from || !to) return false;
  const allowed = EXAM_SESSION_ALLOWED_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

function isSnapshotComplete(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    return false;
  }

  const hasTopLevelRefs = Boolean(
    snapshot.assessment &&
    snapshot.assessmentVersion &&
    snapshot.subject &&
    snapshot.campaign &&
    snapshot.slot
  );

  if (!hasTopLevelRefs) {
    return false;
  }

  if (!Array.isArray(snapshot.sections) || snapshot.sections.length === 0) {
    return false;
  }

  for (const section of snapshot.sections) {
    if (!section || !String(section.title || section.code || '').trim()) {
      return false;
    }

    const questions = normalizeList(section.questions);
    if (questions.length === 0) {
      return false;
    }

    for (const question of questions) {
      if (!question || !question.question) {
        return false;
      }

      const typedQuestion = question.question;
      if (!String(typedQuestion.code || typedQuestion.title || '').trim()) {
        return false;
      }

      if (!String(typedQuestion.questionText || '').trim()) {
        return false;
      }

      const questionType = String(typedQuestion.type || '').trim();
      const options = normalizeList(typedQuestion.options);
      if (['single_choice', 'multiple_choice', 'true_false'].includes(questionType)) {
        if (options.length < 2) return false;
        const correctOptions = options.filter((option) => option?.isCorrect === true);
        if (questionType === 'multiple_choice') {
          if (correctOptions.length === 0) return false;
        } else if (correctOptions.length !== 1) {
          return false;
        }
      }

      if (Number(question.points || 0) <= 0) {
        return false;
      }
    }
  }

  return Number(snapshot.durationMinutes || 0) > 0;
}

function buildAssessmentSessionSnapshot(versionRecord, context = {}) {
  if (!versionRecord || typeof versionRecord !== 'object') {
    return null;
  }

  const assessment = context.assessment || versionRecord.assessment || null;
  const subject = context.subject || assessment?.subject || null;
  const campaign = context.campaign || null;
  const slot = context.slot || null;

  const sections = normalizeList(versionRecord.sections).map((section) => ({
    id: section?.id ?? section?.documentId ?? null,
    documentId: section?.documentId ?? null,
    code: section?.code || '',
    title: section?.title || '',
    description: section?.description || '',
    instruction: section?.instruction || '',
    questionDisplayMode: section?.questionDisplayMode || 'single',
    shuffleQuestions: section?.shuffleQuestions === true,
    order: Number(section?.order || 0),
    questions: normalizeList(section?.questions).map((assessmentQuestion) => ({
      id: assessmentQuestion?.id ?? assessmentQuestion?.documentId ?? null,
      documentId: assessmentQuestion?.documentId ?? null,
      order: Number(assessmentQuestion?.order || 0),
      points: Number(assessmentQuestion?.points ?? 1),
      required: assessmentQuestion?.required !== false,
      config: assessmentQuestion?.config || null,
      question: {
        id: assessmentQuestion?.question?.id ?? assessmentQuestion?.question?.documentId ?? null,
        documentId: assessmentQuestion?.question?.documentId ?? null,
        code: assessmentQuestion?.question?.code || '',
        title: assessmentQuestion?.question?.title || '',
        questionText: assessmentQuestion?.question?.questionText || '',
        questionTextType: assessmentQuestion?.question?.questionTextType || 'plain_text',
        type: assessmentQuestion?.question?.type || 'single_choice',
        difficulty: assessmentQuestion?.question?.difficulty || null,
        correctAnswer: assessmentQuestion?.question?.correctAnswer ?? null,
        explanation: assessmentQuestion?.question?.explanation || '',
        rubric: assessmentQuestion?.question?.rubric || null,
        questionStatus: assessmentQuestion?.question?.questionStatus || 'draft',
        options: normalizeList(assessmentQuestion?.question?.options).map((option) => ({
          id: option?.id ?? option?.documentId ?? null,
          documentId: option?.documentId ?? null,
          label: option?.label || '',
          value: option?.value || '',
          content: option?.content || '',
          isCorrect: option?.isCorrect === true,
          order: Number(option?.order || 0),
          explanation: option?.explanation || '',
        })),
      },
    })),
  }));

  const snapshot = {
    capturedAt: new Date().toISOString(),
    version: {
      id: versionRecord?.id ?? versionRecord?.documentId ?? null,
      documentId: versionRecord?.documentId ?? null,
      code: versionRecord?.code || '',
      title: versionRecord?.title || '',
      version: Number(versionRecord?.version || 0),
      versionStatus: versionRecord?.versionStatus || 'draft',
      durationMinutes: Number(versionRecord?.durationMinutes || 0),
      instructions: versionRecord?.instructions || '',
      description: versionRecord?.description || '',
    },
    assessmentVersion: {
      id: versionRecord?.id ?? versionRecord?.documentId ?? null,
      documentId: versionRecord?.documentId ?? null,
      code: versionRecord?.code || '',
      title: versionRecord?.title || '',
      version: Number(versionRecord?.version || 0),
      versionStatus: versionRecord?.versionStatus || 'draft',
      durationMinutes: Number(versionRecord?.durationMinutes || 0),
    },
    assessment: {
      id: assessment?.id ?? assessment?.documentId ?? null,
      documentId: assessment?.documentId ?? null,
      code: assessment?.code || '',
      name: assessment?.name || '',
      status: assessment?.status || 'draft',
    },
    subject: {
      id: subject?.id ?? subject?.documentId ?? null,
      documentId: subject?.documentId ?? null,
      code: subject?.code || '',
      title: subject?.title || '',
      subjectStatus: subject?.subjectStatus || 'active',
    },
    campaign: campaign ? {
      id: campaign?.id ?? campaign?.documentId ?? null,
      documentId: campaign?.documentId ?? null,
      code: campaign?.code || '',
      name: campaign?.name || '',
      status: campaign?.status || 'draft',
    } : null,
    slot: slot ? {
      id: slot?.id ?? slot?.documentId ?? null,
      documentId: slot?.documentId ?? null,
      code: slot?.code || '',
      name: slot?.name || '',
      startAt: slot?.startAt || null,
      endAt: slot?.endAt || null,
      status: slot?.status || 'draft',
    } : null,
    durationMinutes: Number(versionRecord?.durationMinutes || 0),
    sections,
  };

  return snapshot;
}

function assertSessionRelationIntegrity(input, context = {}) {
  const tenantId = context.tenantId;
  const subjectId = context.subjectId;
  const assessmentId = context.assessmentId;
  const assessmentVersionId = context.assessmentVersionId;

  if (!tenantId) {
    throw new Error('Tenant is required');
  }

  if (!subjectId || !assessmentId || !assessmentVersionId) {
    throw new Error('Subject, assessment and assessment version are required');
  }

  if (String(input?.subject) !== String(subjectId)) {
    throw new Error('Selected subject does not match the session payload');
  }

  if (String(input?.assessment) !== String(assessmentId)) {
    throw new Error('Selected assessment does not match the session payload');
  }

  if (String(input?.assessmentVersion) !== String(assessmentVersionId)) {
    throw new Error('Selected assessment version does not match the session payload');
  }

  return true;
}

function ensureVersionIsEligibleForSession(versionRecord, assessment, subject, options = {}) {
  const {
    allowDraft = false,
    enforceStatus = true,
  } = options || {};

  if (!versionRecord) {
    throw new Error('Assessment version is required');
  }

  if (!assessment) {
    throw new Error('Assessment is required');
  }

  if (!subject) {
    throw new Error('Subject is required');
  }

  const subjectValidation = validateAssessmentSubjectMatch(assessment, subject);
  if (!subjectValidation.valid) {
    throw new Error(subjectValidation.reason);
  }

  if (String(versionRecord?.assessment?.id ?? versionRecord?.assessment ?? '') !== String(assessment?.id ?? assessment?.documentId ?? '')) {
    throw new Error('Assessment version must belong to the selected assessment');
  }

  const versionStatus = String(versionRecord?.versionStatus || '').toLowerCase();
  if (versionStatus === 'retired') {
    throw new Error('Assessment version đã ngừng sử dụng và không thể dùng cho phiên thi');
  }

  if (enforceStatus) {
    const allowedStatuses = allowDraft
      ? new Set(['draft', 'published', 'ready', 'locked', 'finalized'])
      : new Set(['published', 'ready', 'locked', 'finalized']);
    if (!allowedStatuses.has(versionStatus)) {
      throw new Error('Assessment version must be in a publishable state before session can be marked ready');
    }
  }

  const duration = Number(versionRecord?.durationMinutes || 0);
  if (duration <= 0) {
    throw new Error('Assessment version must have a valid duration');
  }

  return true;
}

function extractRelationNumericId(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') {
    const parsed = Number(value.id);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function extractRelationDocumentId(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'object' && typeof value.documentId === 'string') {
    return value.documentId.trim() || null;
  }
  return null;
}

function relationsMatch(left, right) {
  const leftId = extractRelationNumericId(left);
  const rightId = extractRelationNumericId(right);
  if (leftId && rightId) return leftId === rightId;

  const leftDocumentId = extractRelationDocumentId(left);
  const rightDocumentId = extractRelationDocumentId(right);
  return Boolean(leftDocumentId && rightDocumentId && leftDocumentId === rightDocumentId);
}

function validateAssessmentSubjectMatch(assessment, sessionSubject) {
  if (!assessment) return { valid: false, reason: 'Assessment is required' };
  if (!sessionSubject) return { valid: false, reason: 'Session subject is required' };
  if (!assessment.subject) return { valid: false, reason: 'Assessment subject relation is missing' };
  if (!relationsMatch(assessment.subject, sessionSubject)) {
    return { valid: false, reason: 'Assessment must belong to the selected subject' };
  }
  return { valid: true, reason: null };
}

module.exports = {
  EXAM_SESSION_ALLOWED_TRANSITIONS,
  normalizeList,
  validateStatusTransition,
  isSnapshotComplete,
  buildAssessmentSessionSnapshot,
  assertSessionRelationIntegrity,
  ensureVersionIsEligibleForSession,
  extractRelationNumericId,
  extractRelationDocumentId,
  relationsMatch,
  validateAssessmentSubjectMatch,
};
